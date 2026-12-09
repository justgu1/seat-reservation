# Spec: Outbox, pagamento, retry, DLQ e Hold expiration

Termos conforme o [GLOSSARY.md](../../GLOSSARY.md).

## Problema

O pagamento é assíncrono e pode ser aprovado, recusado, falhar temporariamente ou nunca responder, enquanto processos caem e a fila sai do ar. Nenhuma Reservation pode ficar PENDING para sempre, nem receber dois resultados.

## Solução

Um worker, em quantas réplicas for preciso, publica o que está no outbox, consome a fila, chama um gateway simulado e leva a Reservation a CONFIRMED ou CANCELLED. Falhas temporárias são repetidas com espera crescente, o que não tem solução vai para a DLQ e o que passa do prazo expira.

## Histórias de usuário

1. Como comprador, quero que a minha Reservation PENDING termine CONFIRMED ou CANCELLED sem eu fazer nada.
2. Como comprador, quero que a aprovação torne meus Seats SOLD junto com a Reservation CONFIRMED.
3. Como comprador, quero que a recusa devolva os Seats a AVAILABLE junto com a Reservation CANCELLED.
4. Como comprador, quero que um Payment decline nunca seja repetido, para não ser cobrado depois de recusado.
5. Como comprador, quero que uma Transient payment failure seja tentada de novo, para não perder os Seats por uma falha passageira.
6. Como organizador, quero que os Seats voltem à venda quando as tentativas se esgotam.
7. Como organizador, quero que uma Reservation parada além do prazo máximo seja cancelada, mesmo com a fila fora do ar.
8. Como comprador, quero que uma Reservation tenha um só resultado final, mesmo com entregas repetidas ou simultâneas.
9. Como comprador, quero que uma aprovação gravada antes da Hold expiration valha, e que uma que chegue depois seja descartada.
10. Como organizador, quero que a queda de um worker no meio do processamento não deixe Reservation presa.
11. Como organizador, quero que a mensagem não se perca se o processo cair entre gravar a Reservation e publicar.
12. Como organizador, quero que a venda continue com o RabbitMQ fora do ar e que o pagamento retome quando ele voltar.
13. Como operador, quero rodar vários workers sem eleger líder e sem configuração por réplica.
14. Como operador, quero que o worker, ao receber `SIGTERM`, pare de consumir e termine o que está fazendo.
15. Como operador, quero encontrar na DLQ as mensagens sem solução, para investigar.
16. Como operador, quero que uma mensagem malformada vá direto para a DLQ, sem ficar em laço.
17. Como avaliador, quero ajustar latência, taxa de recusa e taxa de falha temporária por variável de ambiente, para provocar cada caminho.
18. Como avaliador, quero ajustar o tempo máximo de hold, para ver a expiração sem esperar.
19. Como operador, quero saber por que cada Reservation foi cancelada.
20. Como operador, quero ver quantas aprovações foram descartadas, porque num gateway real pediriam estorno.

## Decisões de implementação

**Relay do outbox** ([ADR 0007](../adr/0007-relay-do-outbox-por-polling-no-worker.md))

- Módulo do worker, separado do consumidor, ativo em todas as réplicas, por polling; continua sem pausa enquanto houver pendência.
- Cada mensagem é tomada por um claim atômico com lease. Publicação persistente com publisher confirm; só depois recebe `publishedAt`. Removida por TTL em 24 h.
- Entrega at-least-once. O `traceparent` do documento é restaurado antes de publicar.

**Filas e consumo** ([ADR 0001](../adr/0001-rabbitmq-como-fila.md), [ADR 0008](../adr/0008-retry-dlq-e-hold-expiration.md))

- Filas clássicas duráveis: `payment`, uma `payment.retry.<n>` por degrau (TTL fixo, dead-letter de volta) e `payment.dlq`, sem consumidor.
- Consumo: soma uma tentativa na Reservation, só se estiver PENDING; se não estiver, ack (antes, ver **Aprovação descartada**). Chama o gateway. Numa transação, muda a Reservation só se ainda estiver PENDING e atualiza os Seats. Ack depois do commit.
- Retry e DLQ: publica com confirm e só então dá ack na original.
- Sem lock nem lease antes do gateway.

| Resultado | Destino |
|---|---|
| Aprovado | CONFIRMED, Seats SOLD |
| Payment decline | CANCELLED (`PAYMENT_DECLINED`), Seats AVAILABLE |
| Transient payment failure ou erro inesperado | próximo degrau |
| Tentativas esgotadas | CANCELLED (`RETRIES_EXHAUSTED`) e mensagem na DLQ |
| Mensagem malformada | DLQ |

**Aprovação descartada**

- Uma aprovação que perde para o cancelamento é marcada na Reservation (`approvalDiscardedAt`), uma só vez; só então saem o log e a métrica.
- Ao receber a mensagem de uma Reservation CANCELLED que teve tentativa e não foi recusada, o worker consulta o gateway, sem cobrar, e descarta a aprovação que encontrar. O mesmo ao esgotar as tentativas.

**Hold expiration**

- Varredura em todas as réplicas, sem líder, com a mesma transição condicional (`HOLD_EXPIRED`).
- `HOLD_TTL_SECONDS` é teto absoluto desde o `createdAt`; retries não o renovam.
- Entre expirar e aprovar, vence quem gravar primeiro; o relógio não é conferido ao aprovar.

**Gateway simulado e portas**

- O gateway cobra uma vez por `reservationId` (chave de idempotência): repetir devolve a mesma resposta final, e uma falha temporária não grava nada. O simulado guarda as cobranças na coleção `gateway_charges`, que faz o papel do banco do provedor; falhar ao acessá-la devolve a entrega, sem gastar retry.
- Portas `PaymentGateway`, `MessagePublisher` e `Clock`; aleatoriedade é função injetada. O consumidor é adaptador de entrada, sem porta.
- O caso de uso do pagamento devolve confirmada, cancelada, ignorada ou falha transitória; o consumidor escolhe retry ou DLQ. O número de retries vem da mensagem; o contador da Reservation é só para o operador.

**Padrões iniciais**, a validar nos testes e no k6:

| Variável ou parâmetro | Padrão |
|---|---|
| `PAYMENT_MIN_LATENCY_MS` / `PAYMENT_MAX_LATENCY_MS` | 200 / 1500 |
| `PAYMENT_DECLINE_RATE` | 0.2 |
| `PAYMENT_TRANSIENT_ERROR_RATE` | 0 |
| `HOLD_TTL_SECONDS` | 120 |
| Retries | 3 (1 s, 5 s, 15 s) |
| Prefetch | 10 |
| Intervalo do relay / lease | 500 ms / 10 s |
| Intervalo da varredura | 5 s |

**Desligamento** ([ADR 0014](../adr/0014-compose-autossuficiente-com-limites-de-memoria.md)): cancela o consumidor, para relay e varredura, termina o que está em andamento e fecha as conexões, em até 30 s.

**Saúde**: o worker tem um HTTP mínimo; `ready` testa MongoDB e RabbitMQ. A conexão com o RabbitMQ se recupera sozinha, e a configuração é validada na subida.

## Decisões de teste

Um bom teste cria uma Reservation por HTTP e observa o que sai: status, Seats e filas. O gateway é controlado pela configuração ou pela porta, nunca por inspeção interna.

- **Comportamento por HTTP e fila** (principal): cada linha da tabela de resultados, expiração, aprovação depois de expirar, entrega repetida, mensagem malformada, RabbitMQ parado e religado, `SIGTERM` com pagamento em andamento.
- **Concorrência**: dois workers sobre as mesmas filas; um só resultado por Reservation.
- **Integração de adaptador**: dois relays não tomam a mesma mensagem enquanto o lease vale; lease vencido é retomado.
- **Unitários do domínio**: transições a partir de PENDING, decisão do resultado do pagamento, cálculo do vencimento.
- **e2e**: `scripts/chaos.sh`, mais `double-booking` e `idempotency` para o estado final.

## Fora do escopo

Gateway real, estorno, reprocessamento automático da DLQ, filas quorum, ordem entre Reservations.

## Notas

- O ADR 0008 não fixa o padrão de `PAYMENT_TRANSIENT_ERROR_RATE`, o intervalo do relay, o lease nem o intervalo da varredura; os valores acima são propostos nesta spec.
- A topologia das filas é declarada pelo worker na subida (proposta desta spec; as migrations cuidam só do MongoDB).
- Sem nenhum worker no ar, nada é publicado nem expira até um voltar.
