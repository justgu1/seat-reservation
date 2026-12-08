# Relay do outbox por polling, no worker, com lease por mensagem

A API grava a mensagem `ReservationCreated` na coleção `outbox`, na transação da reserva, e não se conecta ao RabbitMQ. Quem publica é o **relay**, um módulo do worker separado do consumidor de pagamento, ativo em todas as réplicas. Ele consulta o `outbox` em intervalo curto e continua sem pausa enquanto houver mensagem pendente.

- Cada mensagem é tomada por um `findOneAndUpdate` atômico, que grava um lease com prazo. Não há líder único.
- A publicação é persistente e com publisher confirm. Só depois do confirm a mensagem recebe `publishedAt`.
- A entrega é **at-least-once**: se o relay cair entre o confirm e a marcação, o lease vence e a mensagem sai de novo. O consumidor só age sobre uma Reservation ainda `PENDING`.
- A mensagem publicada é removida por índice TTL em `publishedAt`, depois de 24 h.
- A mensagem leva só `reservationId` e `eventId`. O documento do outbox guarda o `traceparent` da requisição HTTP, que o relay restaura antes de publicar, para o trace seguir até o worker.

## Considered Options

- **Change streams**: latência menor e quase nenhum custo ocioso, mas todas as réplicas recebem o mesmo aviso, é preciso guardar o resume token (que deixa de servir quando a operação sai do oplog) e um lease vencido não gera aviso. O polling continuaria necessário, e seriam dois caminhos em vez de um. A latência extra do polling é pequena perto do pagamento simulado, de 200 a 1500 ms.
- **Relay na API**: publicaria logo após o commit, mas poria o RabbitMQ como dependência das réplicas que atendem requisições.
- **Processo próprio para o relay**: mais um container no limite de 2 vCPU e 7 GB.
- **Líder único**: preservaria a ordem de publicação, que não importa porque cada Reservation é independente, ao custo de uma eleição.
- **Publicar direto da requisição**: não há transação que cubra o MongoDB e o RabbitMQ; uma queda entre os dois deixaria a Reservation sem mensagem.

## Consequences

Com o RabbitMQ fora do ar, a API continua respondendo `201`, os Seats ficam `HELD` e as mensagens se acumulam no `outbox` até a fila voltar. Por isso o `GET /health/ready` da API depende só do MongoDB. Sem nenhum worker no ar, nada é publicado. Uma queda longa não pode segurar Seats para sempre: isso é papel da Hold expiration.
