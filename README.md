# Reserva de Assentos

API de reserva de assentos sob disputa: muitas pessoas tentando os mesmos lugares ao mesmo tempo, em várias réplicas, com pagamento confirmado depois. Solução do [desafio](TARGET.md), com o contrato em [`openapi.yaml`](openapi.yaml).

NestJS 11 · MongoDB 8 · RabbitMQ 4 · OpenTelemetry · Grafana, Prometheus, Loki e Tempo · nginx.

## Como rodar

Requisitos: Docker com Compose. Nada mais.

```bash
docker compose up -d --build --scale api=3 --scale worker=2
```

Sem passo manual. O comando só retorna com a API respondendo.

| O quê | Onde |
|---|---|
| API, distribuída entre as réplicas | http://localhost:8080 |
| Grafana (abre na Visão geral) | http://localhost:3000 |
| Painel do RabbitMQ (só na máquina local) | http://127.0.0.1:15672 |

Para parar e apagar os dados: `docker compose down -v`.

### Usando a API

```bash
EVENT=$(curl -s localhost:8080/events -H 'content-type: application/json' \
  -d '{"name":"Show","startsAt":"2027-03-10T20:00:00Z","rows":2,"seatsPerRow":10}')
ID=$(echo "$EVENT" | sed -E 's/.*"id":"([^"]+)".*/\1/')

curl -i localhost:8080/events/$ID/reservations -H 'content-type: application/json' \
  -H "Idempotency-Key: $(cat /proc/sys/kernel/random/uuid)" -d '{"seatIds":["A1","A2"]}'
```

**Use um UUID como `Idempotency-Key`** (no macOS, `uuidgen`), um por intenção de reserva, e repita o mesmo ao reenviar. Sem autenticação a chave é global: duas pessoas que escolham `pedido-1` colidem, e a segunda recebe `422` ou a Reservation da primeira. O contrato completo está em [`openapi.yaml`](openapi.yaml).

### Configuração

Por variável de ambiente, validada na subida: um processo com configuração inválida não sobe.

| Variável | Padrão | Para quê |
|---|---|---|
| `PAYMENT_MIN_LATENCY_MS`, `PAYMENT_MAX_LATENCY_MS` | `200`, `1500` | latência do gateway de pagamento simulado |
| `PAYMENT_DECLINE_RATE` | `0.2` | taxa de recusa |
| `PAYMENT_TRANSIENT_ERROR_RATE` | `0` | taxa de falha temporária, que aciona o retry |
| `PAYMENT_RETRY_DELAYS_MS` | `1000,5000,15000` | espera antes de cada retry; uma fila `payment.retry.<n>.<delay>` por valor (veja abaixo) |
| `HOLD_TTL_SECONDS` | `120` | prazo máximo de uma reserva PENDING, contado do `createdAt`; vencida, vira CANCELLED (`HOLD_EXPIRED`) |
| `EXPIRATION_INTERVAL_MS` | `5000` | intervalo da varredura de expiração, em cada worker |
| `IDEMPOTENCY_TTL_SECONDS` | `86400` | validade da Idempotency Key |
| `SEED_ENABLED` | `true` | cria um Event de demonstração |
| `OTEL_TRACES_SAMPLER_ARG` | `1` | fração dos traces mantida (1 = todos; `0.1` = 10%); a decisão vale para a requisição inteira |
| `OTEL_TRACES_SAMPLER` | `parentbased_traceidratio` | amostrador, dos nomes padrão do OpenTelemetry |

As demais variáveis `OTEL_*` do OpenTelemetry também valem (por exemplo `OTEL_METRIC_EXPORT_INTERVAL`, em ms, padrão 15000, e `OTEL_SDK_DISABLED=true`, que desliga a telemetria). Quem sobe a stack pode alterá-las: `PAYMENT_DECLINE_RATE=0.5 docker compose up -d ...`.

### Observabilidade

A API e o worker enviam métricas, logs e traces por OTLP só ao OpenTelemetry Collector, que os entrega ao Prometheus, ao Loki e ao Tempo; o Grafana já sobe com as três fontes de dados provisionadas ([ADR 0002](docs/adr/0002-observabilidade-em-componentes-separados.md)). Nada depende deles: sem o Collector a aplicação funciona normalmente.

- **Grafana** em http://localhost:3000: entre como `admin`, senha `admin123` (ou a de `GRAFANA_ADMIN_PASSWORD`, que vale na primeira subida do volume). Não há acesso anônimo.
- **Métricas das requisições**: `http.server.request.duration` por método, rota e status (sem os health checks) e `api.errors` por `code` e rota. No Prometheus os nomes ficam `http_server_request_duration_seconds` e `api_errors_total`.
- **Métricas de negócio**, contadas só depois do commit e sem ids em labels:

| Métrica | Labels | O que conta |
|---|---|---|
| `reservations.created`, `reservations.confirmed` | | Reservations criadas e confirmadas |
| `reservations.cancelled` | `reason` | canceladas, por Cancellation reason |
| `reservations.confirmation.duration` | | segundos da criação à confirmação |
| `reservations.idempotent_replays` | | reenvios respondidos com a mesma Reservation |
| `payment.attempts` | `result`: `approved`, `declined`, `transient_failure`, `error` | chamadas ao gateway, contadas quando ele responde, não no commit |
| `payment.approvals.discarded` | | aprovações de Reservations já canceladas |
| `outbox.pending`, `outbox.oldest_pending.age` | | mensagens a publicar; iguais em todos os workers, agregar com `max` |

- **Filas**: o Prometheus coleta o plugin do RabbitMQ (`rabbitmq_detailed_queue_messages`, `rabbitmq_detailed_queue_consumers`), fila a fila.
- **Logs**: JSON no stdout e no Loki, com `trace_id`, `span_id` e serviço. Uma linha por requisição (método, rota, status, código do erro, duração, réplica e, quando houver, `eventId` e `reservationId`) e uma por mudança de estado da Reservation (`reservationId`, `eventId`, estado, Cancellation reason, tentativas de pagamento e tempo desde o `createdAt`). Nunca corpos nem headers.
- **Traces**: um só por Reservation, da requisição ao resultado, passando pelo outbox, pela fila e pelos retries ([ADR 0012](docs/adr/0012-um-trace-por-reservation-atraves-da-fila.md)). `outbox wait` e `queue wait` mostram as esperas (a segunda inclui o atraso do retry). Cada Hold expiration abre o próprio trace, `hold expiration`, com um link para o da requisição. No Grafana, do log para o trace (campo `trace_id`) e do trace para os logs.

#### Dashboards e alertas

São três, na pasta **Seat Reservation** e no menu **Dashboards** do topo de cada um.

O Grafana abre no dashboard **Visão geral** ([ADR 0013](docs/adr/0013-tres-dashboards-no-grafana.md)), em [`infra/grafana/dashboards`](infra/grafana/dashboards): totais do período, a jornada API → Outbox → Fila → Worker → Resultado da esquerda para a direita, as rotas e os logs e traces. Para a tela inteira sem rolar, use o botão **Ajustar à tela** (ou http://localhost:3000/d/seat-overview?kiosk&autofitpanels): esconde os menus e encolhe as linhas até caber na janela. Foi desenhada para 1920×1080 (F11); em janelas menores cabe, mas os traces e as legendas ficam apertados. A variável **Percentil por rota** escolhe p50, p95 ou p99 no gráfico por rota. As edições vão no arquivo: a interface não salva. Os totais do período são estimativas do Prometheus (`increase` extrapola até a borda da janela) e podem passar alguns por cento do que está no banco, sobretudo logo depois de a stack subir.

| Dashboard | Para quê |
|---|---|
| **Requisições** | Filtrar por método, rota, status, código, `trace_id`, `reservationId` e `eventId`; agregados por rota e status, código, Event e réplica; distribuição de latência e uma linha por requisição. |
| **Transações** | Reservations terminadas por resultado, Event e número de tentativas; tempo por passo (outbox, fila, pagamento); a lista, e o trace e os logs da escolhida (clique no `trace_id` → **Ver o trace**). |

Os agregados de Requisições e Transações vêm dos logs (os ids não são label de métrica), então cobrem as 24 h de retenção do Loki. O tempo por passo vem dos traces e não segue os filtros.

Os alertas ficam em [`infra/grafana/provisioning/alerting`](infra/grafana/provisioning/alerting) e aparecem só no Grafana, sem notificação externa. A lista da Visão geral mostra os que estão pendentes ou disparados; todos estão em **Alerting → Alert rules**.

| Alerta | Dispara quando |
|---|---|
| 5xx acima de 1% | no último minuto, por 30 s |
| p95 de rota acima de 1 s | numa rota qualquer, por 1 min |
| Mensagem na payment.dlq | há mensagem na DLQ |
| Outbox pendente há mais de 30 s | a mensagem mais antiga passa de 30 s |
| Fila payment sem consumidor | nenhum worker consome por 30 s, ou o RabbitMQ não responde |

#### Mudar `PAYMENT_RETRY_DELAYS_MS`

O delay é o TTL da fila, que o RabbitMQ não deixa mudar, então o nome da fila o carrega (`payment.retry.<n>.<delay>`). Com valores novos o worker declara filas novas e não precisa de nenhum passo manual; as filas antigas continuam entregando de volta à `payment` o que já estava nelas e depois ficam vazias, e podem ser apagadas quando quiser.

## Demonstrando a DLQ

Com a stack de pé, na raiz do repositório (Linux, macOS, WSL, Codespaces ou Git Bash):

```bash
./scripts/dlq.sh             # o caminho real, em cerca de 1 min
./scripts/dlq.sh malformed   # mensagem inválida, na DLQ na hora
./scripts/dlq.sh clear       # esvazia a DLQ, e o alerta se resolve
```

- **Sem argumento**: recria os workers com `PAYMENT_TRANSIENT_ERROR_RATE=1`, cria um Event e uma Reservation, espera os três retries (1 s, 5 s e 15 s) e mostra a Reservation `CANCELLED` e a mensagem na `payment.dlq`, com `x-dlq-reason: retries-exhausted`. Ao sair, recria os workers com a configuração normal. Enquanto isso, qualquer outro pagamento também falha.
- **`malformed`**: publica na `payment` um texto que não é um pagamento; o worker o manda direto para a DLQ (`x-dlq-reason: malformed`). Sem o script:

```bash
curl -u seat:seat http://127.0.0.1:15672/api/exchanges/%2F/amq.default/publish -H 'content-type: application/json' \
  -d '{"properties":{},"routing_key":"payment","payload":"nao-e-json","payload_encoding":"string"}'
```

| Onde olhar | O que aparece |
|---|---|
| Grafana, **Visão geral**, `3 · Fila` | `DLQ` com a contagem, em vermelho |
| Grafana, **Visão geral**, `Mensagens nas filas` | no caminho real, a mensagem passa por `retries` e termina em `dlq` |
| Grafana, **Visão geral**, `Alertas` | `Mensagem na payment.dlq` disparado, em até meio minuto |
| Grafana, **Transações** | no caminho real, `CANCELLED` / `RETRIES_EXHAUSTED` com 4 tentativas; clique no `trace_id` para ver o trace com os retries e os logs |
| Painel do RabbitMQ (http://127.0.0.1:15672, `seat` / `seat`), fila `payment.dlq`, **Get messages** | o corpo e o header `x-dlq-reason` |

Nada consome a DLQ: a mensagem fica lá até alguém apagá-la.

## Como testar

Requer Node 24 (`.node-version`) e Docker. No WSL, clone dentro do Linux (por exemplo em `~/`), não em `/mnt/c`: pelo disco do Windows os processos demoram a subir e os testes que os iniciam estouram o tempo.

```bash
npm ci
npm run quality   # formato, tipos, lint, testes e build: o mesmo comando do CI
npm test          # só a suíte
```

Os testes sobem MongoDB e RabbitMQ reais com Testcontainers. Incluem os unitários do domínio e os de concorrência, com três instâncias da API contra o mesmo banco.

A cada push o [CI](.github/workflows/ci.yml) roda o `quality`, gera a imagem e sobe a stack completa (3 APIs, 2 workers) para rodar `lost-update`, `double-booking`, `idempotency` e `chaos.sh`.

Os cenários do desafio, com a stack de pé:

```bash
# Linux e Codespaces
docker run --rm --network host -v "$PWD/k6:/scripts:ro" grafana/k6:2.4.0 run /scripts/double-booking.js
# macOS e Windows (Docker Desktop)
docker run --rm -e BASE_URL=http://host.docker.internal:8080 -v "$PWD/k6:/scripts:ro" grafana/k6:2.4.0 run /scripts/double-booking.js

./scripts/chaos.sh   # derruba um worker no meio do processamento
```

Os cenários são `double-booking.js`, `lost-update.js`, `idempotency.js` e `load.js` (observacional).

## Decisões, alternativas e trade-offs

Cada decisão tem um ADR curto, com as alternativas consideradas e as consequências.

| Decisão | Alternativas e trade-off |
|---|---|
| [RabbitMQ como fila](docs/adr/0001-rabbitmq-como-fila.md) | Kafka é pesado para o limite de recursos; Redis Streams e NATS exigem montar retry e DLQ à mão; o Azure Service Bus depende de emulador e SQL Server. |
| [Observabilidade em componentes separados](docs/adr/0002-observabilidade-em-componentes-separados.md) | Em vez de uma imagem tudo-em-um, cada peça tem limite próprio e pode ser derrubada e explicada. Custo: mais arquivos de configuração. |
| [MongoDB em replica set de um nó](docs/adr/0003-mongodb-em-replica-set-de-um-no.md) | Transação com vários documentos exige replica set. Custo: sem redundância. O PostgreSQL resolveria igualmente bem. |
| [Hexagonal com DDD pragmático](docs/adr/0004-hexagonal-com-ddd-pragmatico.md) | As regras testam sem infraestrutura. Em vez das camadas padrão do NestJS, que misturam regra, framework e banco. |
| [Seats em coleção própria](docs/adr/0005-seats-em-colecao-propria.md) | Só há disputa quando duas pessoas querem o mesmo assento. Custo: criar um Event insere até 2.600 documentos. |
| [Idempotency Key na transação da reserva](docs/adr/0006-idempotency-key-na-transacao-da-reserva.md) | Sem estado "em processamento", que uma queda deixaria preso. |
| [Relay do outbox por polling no worker](docs/adr/0007-relay-do-outbox-por-polling-no-worker.md) | A mensagem nunca se perde e a API não depende da fila. Custo: um pouco de latência. |
| [Retry, DLQ e Hold expiration](docs/adr/0008-retry-dlq-e-hold-expiration.md) | Filas clássicas com backoff por TTL; a expiração funciona mesmo com a fila fora do ar. |
| [Monorepo com npm workspaces](docs/adr/0009-monorepo-com-npm-workspaces.md) | A fronteira do domínio é garantida pela estrutura. Nx e Turborepo não se justificam para quatro pacotes. |
| [Sessão da transação implícita](docs/adr/0010-sessao-da-transacao-implicita.md) | As portas não carregam detalhe de persistência. |
| [Migrations e seed em serviço próprio](docs/adr/0011-migrations-e-seed-em-servico-proprio.md) | Um único executor, com histórico, em vez de cada réplica criar índices. |
| [Um trace por Reservation](docs/adr/0012-um-trace-por-reservation-atraves-da-fila.md) | A história inteira numa tela do Tempo. |
| [Três dashboards no Grafana](docs/adr/0013-tres-dashboards-no-grafana.md) | Visão geral numa tela, mais Requisições e Transações. |
| [Compose autossuficiente](docs/adr/0014-compose-autossuficiente-com-limites-de-memoria.md) | Sobe de um clone limpo, com limite só de memória: com 2 vCPUs, uma cota de CPU estrangularia quem está ocupado. |

Mais detalhes: [`docs/adr/`](docs/adr), [`docs/specs/`](docs/specs) e o vocabulário do domínio em [`GLOSSARY.md`](GLOSSARY.md).

### MongoDB ou PostgreSQL

O MongoDB era obrigatório. Se a escolha fosse livre, eu ficaria com o PostgreSQL para este problema, que é de integridade entre poucas entidades:

| | MongoDB (usado) | PostgreSQL |
|---|---|---|
| Disputa pelo mesmo assento | A transação que perde recebe `WriteConflict` e o driver a refaz do começo; sob muita disputa isso aparece na latência. | A segunda transação espera o lock da linha e vê o resultado, sem refazer. |
| Transação com várias coleções | Exige replica set, mesmo com um nó só. | Nativa. |
| Garantias no banco | Índices únicos; o resto é regra do código. | Também chaves estrangeiras e `CHECK`. |
| Fila do outbox | Lease por documento com `findOneAndUpdate`. | `FOR UPDATE SKIP LOCKED`. |
| Expirar Idempotency Key e outbox publicado | Índice TTL, sem código. | Um job de limpeza. |

A regra "um assento, uma pessoa" não depende dessa escolha: nos dois é um update condicional (só quem está `AVAILABLE`) dentro de uma transação. As portas do domínio não conhecem o banco ([ADR 0004](docs/adr/0004-hexagonal-com-ddd-pragmatico.md), [ADR 0010](docs/adr/0010-sessao-da-transacao-implicita.md)), então a troca ficaria nos adaptadores e nas migrations.

### A observabilidade

A aplicação fala só OTLP, com o OpenTelemetry Collector; trocar um backend é mudar a configuração dele. Métricas vão para o Prometheus, logs para o Loki, traces para o Tempo, e o Grafana junta os três pelo `trace_id`. Separados, e não na imagem tudo-em-um `grafana/otel-lgtm`: cada um tem limite de memória próprio, pode ser derrubado e explicado sozinho, e o desenho é o mesmo de uma instalação real. Custos: cinco containers, cinco arquivos de configuração e cerca de 2,75 GB do limite de memória. Um serviço hospedado exigiria credenciais, o que o desafio proíbe.

Os ids não são label de métrica, para não explodir a cardinalidade: o que é por Event ou por Reservation sai dos logs e dos traces.

## Medição no limite de recursos

Clone limpo, `up` com 3 APIs e 2 workers, e **todos os containers, k6 incluído, presos a 2 CPUs** de uma máquina de 4 com 7 GB (WSL). É a medição local; a do Codespace vem logo depois.

- `double-booking`, `lost-update`, `idempotency` e `chaos.sh` passam; nenhum `5xx` nem `429`.
- Nenhum container reiniciou nem foi morto por falta de memória. Os picos somados ficaram perto de 2,5 GB.
- `load.js`, depois dos outros cenários: 12.146 requisições sem falha, **p50 de 8 ms, p95 de 0,21 s e p99 de 0,50 s**, com 11 iterações descartadas pelo k6.
- Nos cenários de rajada o p95 é maior, por poucos segundos: 1,9 s no `double-booking` e 1,1 s no `lost-update`.

Carga constante com a stack aquecida, antes e depois dos ajustes de CPU do [ADR 0014](docs/adr/0014-compose-autossuficiente-com-limites-de-memoria.md):

| Carga | p95 antes | p95 depois | Vazão atendida antes → depois |
|---|---|---|---|
| 120 req/s | 22 s | 0,10 s | 80 → 119 req/s |
| 150 req/s | 19 s | 1,35 s | 98 → 146 req/s |

Logo depois de subir a stack é mais lenta: a 90 req/s, a primeira rodada teve p95 de 0,49 s e a terceira, de 0,03 s. Repetições da mesma medição variam em torno de 15%.

### No Codespace de 2 cores

Mesma sequência num Codespace (2 vCPUs, 8 GB), sem prender CPU: cenários, `chaos.sh` e `load.js` duas vezes, a primeira poucos minutos depois de a stack subir.

- Os quatro cenários passam; nenhuma requisição falhou, nenhum `5xx` nem `429`, nenhum container morto por memória. Os picos somados ficaram perto de 2,8 GB.

| `load.js` | p50 | p95 | p99 | Iterações descartadas |
|---|---|---|---|---|
| 1ª rodada | 24 ms | 1,29 s | 2,56 s | 320 |
| 2ª rodada | 16 ms | 0,43 s | 0,79 s | 48 |

- O alerta **p95 de rota acima de 1 s disparou** durante os cenários e a primeira rodada, e não na segunda. É mais lento que a medição local: aqueça com uma rodada do `load.js` antes de apresentar.
- O RabbitMQ morria uma vez em cada subida limpa: o healthcheck rodava como `root` e criava o cookie do Erlang antes do servidor. Rodando como o usuário `rabbitmq`, não houve reinício nas 4 subidas seguintes.
- Os números variam bastante entre rodadas no Codespace: em subidas posteriores, o p95 do `load.js` logo após o `double-booking` ficou entre 0,43 e 0,66 s. A rota de reserva passa de 1 s por 1 a 2 minutos sob essa disputa.
- Guardar só 10% dos traces (`OTEL_TRACES_SAMPLER_ARG=0.1`) baixou o p95 do `load.js` para 0,16 s, mas a rota de reserva ainda passou de 1 s por cerca de 1 minuto. Não é o padrão: 9 em cada 10 Reservations ficariam sem trace.
- Testado e não adotado: recusar o assento ocupado antes de abrir a transação não melhorou o p95.

## Limitações conhecidas

- **Sem alta disponibilidade.** MongoDB, RabbitMQ e observabilidade têm uma instância: perder o container do banco é perder os dados até ele voltar.
- **Sem autenticação.** Por isso a Idempotency Key é global e dois clientes que escolham a mesma chave colidem. Use um UUID.
- **Sem rate limit**, de propósito: o k6 trata `429` como falha.
- **O relay e a expiração de reservas dependem de um worker no ar.** As métricas do outbox também são medidas por ele: sem nenhum worker, a Visão geral mostra "sem worker" e quem avisa é o alerta de fila sem consumidor, não o do outbox.
- **O gateway pode ser chamado duas vezes** em entregas simultâneas ou repetidas; o `reservationId` é a chave de idempotência, então a cobrança é uma só e só um resultado é gravado.
- **Sem estorno.** Uma aprovação que chega depois do cancelamento é registrada (`approvalDiscardedAt`, log e métrica), mas nada é devolvido.
- **A DLQ não é reprocessada sozinha**: serve para inspeção.
- **Os contadores de um Event são calculados a cada consulta**: corretos por construção, ao custo de uma agregação.
- **O Tempo roda em modo monolítico**, indicado para instalações pequenas, não para produção.
- **O limite de 2 vCPUs não é simulado no CI.**

## O que faria com mais tempo

- MongoDB com três nós, autenticação e a Idempotency Key escopada por cliente.
- Reprocessamento controlado da DLQ e estorno das aprovações descartadas.
- Change streams para o relay, mantendo o polling como reforço.
- Paginação do mapa de assentos e limite de reservas por pessoa.
- Deploy em Kubernetes, com o mesmo desenho de observabilidade.
- Os cenários do k6 no CI sob o limite real de CPU e memória.

## Como usei IA

Usei o **Claude Code** (Anthropic), em terminal, do planejamento à implementação:

- **Decisões.** A ferramenta levantava opções e alternativas e fazia perguntas; **as decisões foram minhas** e estão registradas nos ADRs, com o que ficou de fora.
- **Pesquisa.** Versões de bibliotecas e imagens foram pesquisadas por um subagente, com fontes.
- **Código.** Escrito test-first, com o comando `quality` rodando a cada passo.
- **Revisão.** Duas revisões independentes por subagentes, uma contra os padrões do repositório e outra contra a spec. Já pegaram erros reais, como um lint que só passava na minha máquina.
- **Medição.** Conclusões da ferramenta foram conferidas rodando a stack, e algumas mudaram.