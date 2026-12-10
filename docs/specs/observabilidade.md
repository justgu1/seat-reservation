# Spec: Métricas, logs, traces, dashboards e alertas

Termos conforme o [GLOSSARY.md](../../GLOSSARY.md).

## Problema

Quem opera a venda precisa ver, numa tela, se a API responde, se as Reservations estão sendo confirmadas e em que ponto do caminho algo travou, e depois seguir uma Reservation específica da requisição até o resultado.

## Solução

A aplicação envia métricas, logs e traces para o Collector; o Grafana sobe já configurado, com dashboards versionados, um trace contínuo por Reservation e alertas por sintoma.

## Histórias de usuário

1. Como avaliador, quero abrir o Grafana já com fontes de dados, dashboards e alertas, sem nenhum clique de configuração.
2. Como operador, quero taxa, erros e latência (p50, p95, p99) por rota.
3. Como operador, quero ver Reservations criadas, confirmadas e canceladas, por Cancellation reason.
4. Como operador, quero ver conflitos e demais 4xx por código de erro, separados dos 5xx.
5. Como operador, quero o tempo entre a criação e a confirmação.
6. Como operador, quero ler a jornada API → Outbox → Fila → Worker → Resultado da esquerda para a direita, para localizar a falha.
7. Como operador, quero a visão geral numa tela só, sem scroll.
8. ~~Como operador, quero uma versão compacta para telas menores.~~ Retirada (ADR 0013).
9. Como operador, quero filtrar requisições por rota, status, `trace_id`, `reservationId`, `eventId` e código.
10. Como operador, quero ver requisições agregadas por réplica, para notar uma que destoa.
11. Como operador, quero listar Reservations por resultado, Event e número de tentativas e abrir o trace da escolhida.
12. Como operador, quero saber o tempo gasto em cada passo, incluindo a espera no outbox e na fila.
13. Como operador, quero logs em JSON com `trace_id` e `span_id`, e saltar do log para o trace.
14. Como operador, quero um único trace da requisição HTTP até o fim do pagamento, com os retries.
15. Como operador, quero que a Hold expiration tenha o próprio trace, ligado ao da requisição original.
16. Como operador, quero alerta para taxa de 5xx, latência alta, mensagem na DLQ, outbox parado e fila sem consumidor.
17. Como operador, quero que a aplicação funcione com a observabilidade fora do ar.
18. Como responsável pelos dados, quero que corpos, headers e dados pessoais nunca entrem na telemetria.

## Decisões de implementação

**Componentes** ([ADR 0002](../adr/0002-observabilidade-em-componentes-separados.md)): OpenTelemetry Collector, Prometheus, Loki, Tempo (`-target=all`) e Grafana. A aplicação só fala OTLP com o Collector; o Collector entrega ao receptor OTLP do Prometheus, ao Loki e ao Tempo. A aplicação não expõe `/metrics`. As métricas das filas vêm do plugin Prometheus do RabbitMQ. Instrumentações escolhidas à mão: http, express, mongodb, amqplib e pino.

**Métricas**

- RED só pelo histograma `http.server.request.duration` (método, rota, status), sem health checks. Erro é 5xx.
- Negócio: o que muda no banco é contado só depois do commit; a chamada ao gateway, quando ele responde. Sem `eventId` ou `reservationId` em label:

| Métrica | Labels |
|---|---|
| `reservations.created` | |
| `reservations.confirmed` | |
| `reservations.cancelled` | `reason` |
| `reservations.confirmation.duration` | |
| `reservations.idempotent_replays` | |
| `api.errors` | `code`, `http_route` |
| `payment.attempts` | `result`: `approved`, `declined`, `transient_failure`, `error`; conta chamadas ao gateway, na resposta dele, sem esperar commit |
| `payment.approvals.discarded` | |
| `outbox.pending`, `outbox.oldest_pending.age` | iguais em todos os workers; agregar com `max` |

**Logs**

- JSON do pino no stdout e por OTLP até o Loki, com `trace_id`, `span_id`, `service` e, quando houver, `reservationId` e `eventId`.
- Uma linha por requisição (menos health), com método, rota, status, código de erro, duração e réplica.
- Uma linha por mudança de estado da Reservation, com Cancellation reason, tentativas e tempo desde o `createdAt`. As tentativas ficam num contador da Reservation, para a Hold expiration também as ter.
- 4xx do contrato em `info`; 5xx em `error`. Corpos e headers nunca.

**Traces** ([ADR 0012](../adr/0012-um-trace-por-reservation-atraves-da-fila.md))

- Relay, publicação, consumo e retries são spans filhos da requisição.
- A espera no outbox e a espera na fila são spans criados pela aplicação.
- A Hold expiration abre trace próprio com span link, usando o `traceparent` gravado na Reservation.
- Amostragem de 100%, configurável; sem spans de health checks nem de polling ocioso.

**Dashboards** ([ADR 0013](../adr/0013-tres-dashboards-no-grafana.md)), em JSON versionado, nesta ordem: Visão geral (totais, jornada, por rota, logs e traces; 1920×1080 em kiosk), Requisições e Transações. Uma variável escolhe o percentil do gráfico por rota.

**Alertas**, por arquivo, sem notificação externa:

1. 5xx acima de 1%.
2. p95 de alguma rota acima de 1 s.
3. Mensagem na `payment.dlq`.
4. Mensagem do outbox pendente há mais de 30 s.
5. Fila `payment` sem consumidor.

**Acesso**: sem leitura anônima; login de administrador documentado no README.

## Decisões de teste

- **Costura principal**: os testes por HTTP e fila verificam, com exportadores em memória, que as métricas de negócio mudam só depois do commit, que o log traz `trace_id` e que o consumo continua o trace da requisição. Não conferem detalhes da instrumentação das bibliotecas.
- A aplicação responde normalmente sem Collector.
- Dashboards, datasources e alertas são verificados à mão, com a stack de pé, o `k6/load.js` e os cenários de falha.

## Fora do escopo

Notificação externa de alertas, retenção de longo prazo, profiling, alta disponibilidade da observabilidade, identificadores como label de métrica.

## Notas

- Validado: a Visão geral cabe sem scroll no Grafana real e o Tempo 3.1 responde o tempo por passo por TraceQL metrics ([ADR 0013](../adr/0013-tres-dashboards-no-grafana.md)).
- A validar na implementação: se as métricas por fila exigidas pelos alertas 3 e 5 saem do plugin na configuração padrão.
- O enunciado aceita acesso anônimo ou login documentado; ficou o login.
- Os limiares dos alertas são ajustados nos testes.
- O protótipo visual está na branch `prototype/dashboard-grafana`, que não é mesclada.
