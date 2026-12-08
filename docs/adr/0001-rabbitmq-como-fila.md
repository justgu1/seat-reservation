# RabbitMQ como fila entre a API e o worker de pagamento

A API publica `ReservationCreated` e o worker de pagamento consome. Escolhemos o RabbitMQ porque ele já traz o que o problema pede: ack manual, com reentrega quando o worker cai (o cenário de `chaos.sh`); dead-letter exchange para montar retry com backoff e DLQ sem código próprio; e uma imagem oficial leve, que cabe no limite de 2 vCPU e 7 GB.

## Considered Options

- **Kafka**: log persistente e replay, mas é pesado para o limite de recursos, e retry/DLQ por mensagem não é nativo.
- **Redis Streams**: leve, mas exige montar à mão a reentrega (`XAUTOCLAIM`), o retry e a DLQ.
- **NATS JetStream**: leve e com ack, mas a equipe conhece menos, e DLQ não é nativa.
- **Azure Service Bus (emulador)**: depende do emulador e de um SQL Server junto; pesado demais.
