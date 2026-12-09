# Retry e DLQ em filas clássicas, com Hold expiration por varredura

O worker consome a fila `payment`. Tudo o que não é resposta final do gateway segue um único caminho de retry, e toda mudança de uma Reservation parte de `PENDING`.

**Topologia**, em filas clássicas duráveis:

- `payment`: recebe `ReservationCreated`.
- `payment.retry.<n>.<delay>`: uma fila por degrau de backoff, com TTL fixo na fila (o delay no nome, porque o TTL de uma fila existente não muda) e dead-letter de volta para a `payment`. Uma fila por degrau evita que um TTL longo segure um curto.
- `payment.dlq`: sem consumidor, só para inspeção; não há reprocessamento automático.

O worker publica na fila de retry ou na DLQ com publisher confirm e só então dá ack na original.

**Consumo**:

1. Soma uma tentativa na Reservation, numa só operação e apenas se ela estiver `PENDING`. Se não estiver, consulta o gateway quando pode haver uma aprovação não registrada (cancelada, com tentativa e sem recusa) e dá ack.
2. Chama o gateway, que cobra uma vez por `reservationId`.
3. Numa transação, muda a Reservation somente se ela ainda estiver `PENDING` e atualiza os Seats.
4. Dá ack depois do commit.

Não há lock nem lease antes do gateway.

| Resultado | Destino |
|---|---|
| Aprovado | `CONFIRMED`, Seats `SOLD`, ack |
| Payment decline | `CANCELLED`, Seats `AVAILABLE`, ack; nunca é repetido |
| Transient payment failure ou erro inesperado | próximo degrau de retry |
| Tentativas esgotadas | cancela a Reservation, libera os Seats e manda a mensagem para a DLQ |
| Mensagem malformada | direto para a DLQ |

**Hold expiration**: um módulo de varredura no worker, ativo em todas as réplicas e sem líder, cancela as Reservations `PENDING` vencidas com a mesma transição condicional. `HOLD_TTL_SECONDS` é um teto absoluto contado do `createdAt`: retries não o renovam, e ele vale com o RabbitMQ fora do ar.

**Expirar contra aprovar**: vence quem fizer primeiro a transição a partir de `PENDING`. Uma aprovação que chega depois da expiração é descartada, com log e métrica. Uma aprovação gravada antes da varredura vale, mesmo com o prazo vencido: o relógio não é conferido ao aprovar.

**Gateway e aprovação descartada**: o `reservationId` é a chave de idempotência, então uma entrega repetida recebe a mesma resposta, mesmo que o worker tenha morrido antes dela. Uma aprovação que não vale mais é marcada na Reservation, uma vez, e só então contada. O gateway simulado guarda as cobranças em `gateway_charges`, no lugar do banco do provedor. Falhar ao ler ou gravar ali não é resposta do provedor: a entrega volta para a fila sem gastar retry.

**Padrões iniciais**, a validar nos testes e no k6: 3 retries (1 s, 5 s e 15 s), prefetch 10 e `HOLD_TTL_SECONDS=120`, abaixo dos 150 s que o `k6/chaos.js` espera.

## Considered Options

- **Filas quorum**: têm limite de reentregas nativo, mas num nó só não dão tolerância a falhas.
- **Expirar só o que já teve tentativa de pagamento, ou renovar o prazo a cada retry**: protege quem está na fila, mas, com o RabbitMQ ou o pagamento parado, os Seats ficariam `HELD` sem prazo.
- **Mensagem atrasada no RabbitMQ para expirar**: falharia justamente com a fila fora do ar.
- **Índice TTL do MongoDB**: apaga documentos, não muda o estado da Reservation nem libera Seats.
- **Deixar `PENDING` quando as tentativas se esgotam**: seguraria os Seats até o prazo sem ninguém tentando pagar.
- **Lock ou lease antes do gateway**: evitaria chamadas repetidas, ao custo de mais um prazo para administrar.

## Consequences

- Com o RabbitMQ fora do ar ou a fila atrasada além do prazo, Reservations são canceladas sem nenhuma tentativa de pagamento.
- Sem nenhum worker no ar, nada expira até um voltar.
- Entregas simultâneas, ou uma falha depois da resposta do gateway, podem chamá-lo duas vezes; a cobrança é uma só e só um resultado é gravado. Uma aprovação descartada pediria estorno, que não é feito.
- Cada tentativa custa uma escrita no lugar da leitura da Reservation.
- Se o cancelamento por tentativas esgotadas também falhar (MongoDB fora), a Hold expiration cobre.
- Uma mensagem que derrube o worker não tem limite de reentregas; depois da Hold expiration, ela é descartada se o worker chegar a ler o status.
