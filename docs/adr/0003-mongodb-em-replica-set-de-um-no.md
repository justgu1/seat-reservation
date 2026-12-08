# MongoDB em replica set de um nó

O MongoDB sobe como replica set de um nó (`--replSet rs0`, iniciado por um healthcheck idempotente), não como standalone. O motivo não é redundância, que um nó não dá: transações com vários documentos dependem do oplog, e o oplog só existe em replica set. Precisamos de transação para criar juntos a reserva, o hold dos assentos, a mensagem do outbox e a chave de idempotência. O MongoDB é obrigatório no desafio; o PostgreSQL resolveria igualmente bem, e esse trade-off fica registrado no README.

## Consequences

Em produção seriam três nós. Com um nó, perder o container é perder o banco até ele voltar, o que é aceitável num ambiente local de avaliação.
