# Seats em coleção própria, com Hold por update condicional

Cada Seat é um documento da coleção `seats`, não um item embutido no Event. O Hold é um único update, dentro de uma transação, que passa para `HELD` apenas os Seats pedidos que estão `AVAILABLE`; se a quantidade alterada for menor que a pedida, a transação é desfeita e a resposta é `409 SEAT_UNAVAILABLE`. Reservation, outbox e Idempotency Key entram na mesma transação. Os contadores de `GET /events/:id` são contados a partir dos Seats a cada consulta, sem número gravado no Event e sem cache. Assim, só há disputa quando duas pessoas querem o mesmo Seat, e os contadores não têm como divergir do mapa.

## Considered Options

- **Seats embutidos no Event**: o tudo-ou-nada caberia num único update, mas todo Hold do mesmo evento escreveria no mesmo documento, com `WriteConflict` mesmo entre assentos diferentes, e o `PATCH` do evento entraria na disputa.
- **Contadores gravados no Event**: leitura instantânea, ao custo de recriar o mesmo documento disputado.
- **Lock distribuído (Redis)**: mais uma peça e mais um modo de falha para garantir o que a transação já garante.

## Consequences

Criar um evento insere até 2.600 Seats (26 fileiras × 100 assentos), na mesma transação do Event. Duas transações no mesmo Seat geram `WriteConflict`; a perdedora é repetida, encontra o Seat ocupado e recebe o `409`. Cada `GET /events/:id` agrega os Seats do evento pelo índice.
