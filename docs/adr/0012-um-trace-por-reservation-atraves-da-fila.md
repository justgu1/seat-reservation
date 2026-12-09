# Um trace por Reservation, através do outbox e da fila

O trabalho assíncrono de uma Reservation continua o trace da requisição que a criou: relay, publicação, consumo e retries são spans filhos, e não span links. Assim a história inteira aparece numa tela só do Tempo.

A Hold expiration é a exceção: a varredura não nasce de uma requisição, então cada expiração abre um trace próprio, com um span link para o original. Para isso o `traceparent` é gravado também na Reservation, porque o documento do outbox é apagado depois de 24 h.

A publicação do relay só entra no trace quando o broker a confirma: com ele fora ou recusando, o relay tenta sem parar, e cada tentativa somaria spans.

## Considered Options

- **Span links no consumo**, como sugere a convenção de mensageria do OpenTelemetry: separa produtor e consumidor, mas obriga a saltar entre traces para seguir uma Reservation, e aqui cada mensagem tem uma só origem.
- **Expiração como filha do trace original**: juntaria tudo, ao custo de um trace aberto por até `HOLD_TTL_SECONDS` ou mais, com a causa (a varredura) escondida.
- **Correlacionar a expiração só por `reservationId` nos logs**: dispensa o campo, mas não liga os traces.

## Consequences

Um trace com retries dura vários segundos e a duração dele não mede latência de requisição; para isso valem as métricas.
