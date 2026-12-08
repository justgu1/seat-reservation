# Spec: Reservations, Hold e idempotência

Termos conforme o [GLOSSARY.md](../../GLOSSARY.md). O contrato é o [openapi.yaml](../../openapi.yaml).

## Problema

Quando as vendas abrem, muitas pessoas disputam os mesmos Seats ao mesmo tempo, em várias réplicas, e os clientes reenviam requisições quando a rede falha. Nenhum Seat pode ir para duas pessoas, um pedido de vários Seats não pode ficar pela metade e um reenvio não pode virar uma segunda compra.

## Solução

A API faz o Hold de todos os Seats pedidos ou de nenhum, cria a Reservation PENDING e registra, na mesma transação, a Idempotency Key e a mensagem que leva ao pagamento. Quem repete o pedido recebe a mesma Reservation.

## Histórias de usuário

1. Como comprador, quero reservar de 1 a 6 Seats de um Event de uma vez, para sentar junto de quem vai comigo.
2. Como comprador, quero receber a Reservation PENDING na hora, sem esperar o pagamento.
3. Como comprador, quero que os Seats fiquem HELD com a minha Reservation assim que recebo o `201`, para ninguém mais levá-los.
4. Como comprador, quero que, se um Seat pedido não estiver AVAILABLE, nenhum seja reservado, para não ficar com parte do pedido.
5. Como comprador, quero `409 SEAT_UNAVAILABLE` com o Seat indisponível na mensagem, para escolher outro.
6. Como comprador, quero que dois pedidos pelo mesmo Seat terminem com um `201` e um `409`, nunca com dois `201` nem com erro `5xx`.
7. Como comprador, quero que pedidos por Seats diferentes do mesmo Event não atrapalhem um ao outro.
8. Como cliente da API, quero `400` para Seat inexistente, repetido, em formato inválido, lista vazia ou com mais de 6.
9. Como cliente da API, quero `404` para um Event que não existe.
10. Como cliente da API, quero `400` quando falta a `Idempotency-Key` ou ela passa de 64 caracteres.
11. Como comprador, quero reenviar o mesmo pedido com a mesma chave e receber a mesma Reservation, para não comprar duas vezes.
12. Como comprador, quero que o reenvio mostre o status atual da Reservation, para saber se já foi CONFIRMED ou CANCELLED.
13. Como comprador, quero que a ordem dos `seatIds` no reenvio não importe.
14. Como comprador, quero `409 IDEMPOTENCY_KEY_IN_PROGRESS` quando o reenvio chega enquanto o primeiro pedido ainda roda, para tentar de novo em seguida.
15. Como comprador, quero `422 IDEMPOTENCY_KEY_REUSED` quando a chave volta com outro pedido, inclusive de outro Event.
16. Como comprador, quero que um pedido recusado (`400`, `404`, `409`) não consuma a chave, para corrigir e repetir.
17. Como comprador, quero que a queda de uma réplica no meio do pedido não prenda a minha chave.
18. Como comprador, quero consultar a Reservation pelo id e ver o status atual.
19. Como cliente da API, quero `404` para uma Reservation que não existe.
20. Como comprador, quero reservar mesmo com a fila fora do ar, para a venda não parar.
21. Como organizador, quero que toda Reservation criada acabe chegando ao pagamento, mesmo que um processo caia entre gravar e publicar.
22. Como operador, quero saber quantos reenvios devolveram uma Reservation existente, para distinguir reenvio de compra nova.

## Decisões de implementação

**Dados** ([ADR 0005](../adr/0005-seats-em-colecao-propria.md), [ADR 0006](../adr/0006-idempotency-key-na-transacao-da-reserva.md), [ADR 0007](../adr/0007-relay-do-outbox-por-polling-no-worker.md))

- Reservation: `eventId`, `seatIds`, `status`, `createdAt`, `updatedAt`, `expiresAt`, Cancellation reason e o `traceparent` da requisição. Índice por `status` e `expiresAt`. A resposta da API traz só os campos do contrato.
- Idempotency Key: a própria chave como id, `fingerprint`, `reservationId`, `createdAt`, com índice TTL.
- Outbox: mensagem `ReservationCreated` com `reservationId` e `eventId`, mais o `traceparent`.

**Transação da reserva**

1. Grava a Idempotency Key (primeira escrita, para o reenvio simultâneo esbarrar nela e não nos Seats).
2. Faz o Hold por um único update condicional a `AVAILABLE`; se alterar menos Seats que o pedido, desfaz tudo.
3. Grava a Reservation e a mensagem do outbox.

`WriteConflict` é repetido pela própria transação; a perdedora encontra o Seat ocupado e recebe o `409`.

**Idempotência**

- A chave é global. O `fingerprint` é o SHA-256 de `eventId` e dos `seatIds` ordenados.
- Vale por `IDEMPOTENCY_TTL_SECONDS` (padrão 24 h). Expirar não altera a Reservation.
- Não há estado "em processamento" nem lease; o reenvio simultâneo não espera.

**Ordem das checagens:** formato (`400`) → Idempotency Key (replay `201`, `422` ou `409`) → Event (`404`) → Seat inexistente (`400`) → Hold (`409`). Seat inexistente é deduzido de `rows` e `seatsPerRow`, sem consultar os Seats.

**Arquitetura** ([ADR 0004](../adr/0004-hexagonal-com-ddd-pragmatico.md), [ADR 0010](../adr/0010-sessao-da-transacao-implicita.md))

- Casos de uso em TypeScript puro, com as portas `UnitOfWork`, `EventRepository`, `SeatRepository`, `ReservationRepository`, `IdempotencyKeyRepository`, `OutboxRepository` e `Clock`; a geração de UUIDv7 é função injetada.
- A sessão da transação é implícita; escrita que exige transação falha em execução se não houver uma ativa.
- A API não se conecta ao RabbitMQ.
- Métricas e logs são registrados pelos adaptadores a partir do resultado, e as contagens só depois do commit.

## Decisões de teste

Um bom teste olha de fora: respostas HTTP, mapa de assentos, contadores e a mensagem que chega à fila. Não confere quantas vezes um repositório foi chamado.

- **Comportamento por HTTP** (principal): tudo-ou-nada, cada linha da tabela de respostas do contrato, ordem das checagens, chave não consumida por pedido recusado, reenvio depois de a Reservation terminar, reserva com o RabbitMQ parado.
- **Concorrência**: três instâncias da API no mesmo processo contra o mesmo MongoDB, disputando os mesmos Seats e repetindo a mesma chave em paralelo; nenhum Seat em duas Reservations, nenhum `5xx`.
- **Integração de adaptador**: duas transações simultâneas inserindo a mesma Idempotency Key (o ADR 0006 exige confirmar o comportamento do MongoDB); escrita fora do `UnitOfWork` falha.
- **Unitários do domínio**: `fingerprint`, regras do pedido (1 a 6, sem repetição, Seat dentro do Event) e ciclo de vida da Reservation.
- **e2e**: `k6/double-booking.js` e `k6/idempotency.js`.

## Fora do escopo

Cancelamento pelo comprador, alterar uma Reservation, listar Reservations, limite de Reservations por pessoa, autenticação.

## Notas

- Sem autenticação, dois clientes que escolham a mesma chave colidem; a documentação deve recomendar UUID.
- O que acontece depois do `201` está na spec de [pagamento](pagamento.md).
