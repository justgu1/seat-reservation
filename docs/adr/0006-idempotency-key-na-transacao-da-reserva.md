# Idempotency Key gravada na transação da reserva

A Idempotency Key é um documento da coleção `idempotency_keys`, gravado na mesma transação que faz o Hold e cria a Reservation e a mensagem do outbox. Ela é a **primeira escrita** da transação, para que um reenvio simultâneo esbarre na chave, e não nos Seats, e receba `409 IDEMPOTENCY_KEY_IN_PROGRESS` em vez de `409 SEAT_UNAVAILABLE`. Se a réplica cair no meio, o MongoDB desfaz tudo e o reenvio vale como a primeira tentativa: não existe chave "em processamento".

- Documento: `_id` (a própria chave), `fingerprint`, `reservationId`, `createdAt`.
- A chave é global, não por Event.
- `fingerprint` é o SHA-256 de `eventId` e dos `seatIds` ordenados; diferente, responde `422 IDEMPOTENCY_KEY_REUSED`.
- Só uma Reservation criada consome a chave: `400`, `404` e `409` a deixam livre.
- O reenvio responde `201` com a mesma Reservation, no status atual.
- O reenvio simultâneo não espera a primeira requisição: recebe o `409` na hora.
- A chave vale 24 h (`IDEMPOTENCY_TTL_SECONDS`), por índice TTL em `createdAt`. Expirar não altera a Reservation.

## Considered Options

- **Chave reservada antes, com lease**: grava "em processamento", reserva e marca "concluída". Uma queda no meio prende a chave até o prazo vencer; um prazo curto demais deixa duas requisições executarem. Só se justifica quando a requisição produz um efeito fora do banco, que a transação não desfaz. Aqui o pagamento é assíncrono.
- **Aguardar o resultado da primeira requisição**: o contrato permite, mas exige novas tentativas, tempo limite e o mesmo `409` quando ele estoura.
- **Chave por Event**: a mesma chave poderia criar uma Reservation em cada Event.

## Consequences

A API não tem autenticação, então dois clientes que escolham a mesma chave colidem; a chave deve ser um identificador aleatório, como um UUID. Um teste de integração precisa confirmar como o MongoDB se comporta quando duas transações simultâneas inserem a mesma chave.

**Confirmado por teste de integração** (`idempotency-key-adapter.spec.ts`, MongoDB 8.0): com a primeira transação ainda aberta, o insert da mesma chave em outra transação falha com `WriteConflict` (112), que vira `IDEMPOTENCY_KEY_IN_PROGRESS` sem nova tentativa; depois do commit, falha com chave duplicada (11000), e o reenvio é respondido como replay (ou `422`). A migration lê `IDEMPOTENCY_TTL_SECONDS` ao criar o índice TTL: mudar o valor exige recriar o índice.
