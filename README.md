# Reserva de Assentos

API de reserva de assentos sob disputa: muitas pessoas tentando os mesmos lugares ao mesmo tempo, em várias réplicas, com pagamento confirmado depois. Solução do [desafio](TARGET.md) (contrato em [`openapi.yaml`](openapi.yaml)).

NestJS 11 · MongoDB 8 (replica set de um nó) · RabbitMQ 4 · OpenTelemetry · Grafana, Prometheus, Loki e Tempo · nginx.

> **Estado da implementação.** O projeto é construído por tickets (issue [#21](https://github.com/justgu1/seat-reservation/issues/21)). Esta tabela diz o que já roda; as seções abaixo descrevem o desenho completo, e o que ainda não existe está marcado.
>
> | Parte | Ticket | Estado |
> |---|---|---|
> | Monorepo, `quality`, compose, health, CI | [#22](https://github.com/justgu1/seat-reservation/issues/22) | pronto, em revisão |
> | Events, Seats e edição com `If-Match` | #23, #24 | a fazer |
> | Reservas, Hold e Idempotency Key | #25, #26 | a fazer |
> | Worker: outbox, pagamento, retry, DLQ, expiração, desligamento | #27 a #30 | a fazer |
> | Observabilidade e dashboards | #31 a #34 | a fazer |
> | Medição final e entrega | #35 | a fazer |

## Como rodar

Requisitos: Docker com Compose. Nada mais.

```bash
docker compose up -d --build --scale api=3 --scale worker=2
```

Sem passo manual: o comando sobe o MongoDB, aplica as migrations (`migrate`, que roda uma vez e termina), a API em três réplicas e o balanceador, e só retorna com a API respondendo.

| O quê | Onde |
|---|---|
| API (nginx, distribui entre as réplicas) | http://localhost:8080 |
| Grafana | http://localhost:3000 (#31) |
| Painel do RabbitMQ | http://127.0.0.1:15672, só na máquina local (#27) |

O Grafana terá leitura anônima habilitada e o login de administrador documentado aqui (#31).

Para parar e apagar os dados: `docker compose down -v`.

> Não use `up --wait`: o Compose o reporta como erro quando um serviço que só roda e termina (`gateway-ready`) não é dependência de outro. O comando acima já espera a API ficar pronta ([ADR 0014](docs/adr/0014-compose-autossuficiente-com-limites-de-memoria.md)).

### Configuração

Tudo por variável de ambiente, validada na subida: um processo com configuração inválida não sobe.

| Variável | Padrão | Para quê |
|---|---|---|
| `MONGODB_URI` | definida no compose | URI do MongoDB, com o nome do banco |
| `PORT` | `3000` | porta da API dentro do container |
| `PAYMENT_MIN_LATENCY_MS`, `PAYMENT_MAX_LATENCY_MS` | `200`, `1500` | latência do gateway simulado (#27) |
| `PAYMENT_DECLINE_RATE` | `0.2` | taxa de recusa (#27) |
| `PAYMENT_TRANSIENT_ERROR_RATE` | `0` | taxa de falha temporária, que aciona o retry (#28) |
| `HOLD_TTL_SECONDS` | `120` | prazo máximo de uma Reservation PENDING (#29) |
| `IDEMPOTENCY_TTL_SECONDS` | `86400` | validade da Idempotency Key (#26) |
| `SEED_ENABLED` | `true` | cria um Event de demonstração (#23) |

As variáveis de pagamento e de hold são repassadas do ambiente de quem sobe a stack, como no enunciado: `PAYMENT_DECLINE_RATE=0.5 docker compose up -d ...`.

## Como testar

```bash
npm ci
npm run quality   # formato, tipos, lint, testes e build: o mesmo comando do CI
npm test          # só a suíte; precisa apenas de Docker
```

Requer Node 24 (`.node-version`). Os testes sobem MongoDB (e, nos tickets do worker, RabbitMQ) reais com Testcontainers, na mesma imagem do compose.

Três níveis, com o peso no de fora:

1. **Comportamento por fora**: a API por HTTP e o worker pela fila, contra bancos reais, incluindo três instâncias da API disputando os mesmos assentos.
2. **Unitários do domínio**, sem Docker.
3. **Integração de adaptador**, só onde o HTTP não alcança (por exemplo, duas transações inserindo a mesma Idempotency Key).

Os cenários do desafio, com a stack de pé (`k6/` e `scripts/chaos.sh`; o CI roda todos menos o `load.js`):

```bash
# Linux e Codespaces
docker run --rm --network host -v "$PWD/k6:/scripts:ro" grafana/k6:2.4.0 run /scripts/double-booking.js
# macOS e Windows (Docker Desktop)
docker run --rm -e BASE_URL=http://host.docker.internal:8080 -v "$PWD/k6:/scripts:ro" grafana/k6:2.4.0 run /scripts/double-booking.js

./scripts/chaos.sh   # derruba um worker no meio do processamento
```

## Arquitetura

```mermaid
flowchart LR
  C[Cliente] --> N[nginx :8080]
  N --> A1[api] & A2[api] & A3[api]
  A1 & A2 & A3 -->|transação: Hold, Reservation, outbox, Idempotency Key| M[(MongoDB)]
  W[worker, 2 réplicas] -->|relay: lê o outbox| M
  W -->|publica| Q[[RabbitMQ]]
  Q -->|consome, paga, confirma ou cancela| W
  A1 & A2 & A3 & W -.OTLP.-> O[Collector] -.-> G[Prometheus, Loki, Tempo, Grafana]
```

- A API **não fala com o RabbitMQ**: grava a mensagem `ReservationCreated` no outbox, na mesma transação da reserva. Quem publica é o worker, e a API segue respondendo mesmo com a fila fora do ar.
- O worker tem três módulos: o **relay** (outbox → fila), o **consumidor** de pagamento e a **varredura** de Hold expiration. Todos rodam em todas as réplicas, sem líder.
- Nada de estado no processo: com uma réplica ou com três o comportamento é o mesmo.

Código em um monorepo npm: `apps/api`, `apps/worker`, `packages/core` (regras do domínio em TypeScript puro) e `packages/infra` (MongoDB, RabbitMQ, configuração, telemetria). O `core` não importa framework, banco, fila nem telemetria, e o lint confere isso. O vocabulário está no [`GLOSSARY.md`](GLOSSARY.md).

### Como cada regra de negócio é garantida

| Regra | Como |
|---|---|
| 1. Um assento nunca vai para duas pessoas | Cada Seat é um documento; o Hold é um update condicional a `AVAILABLE`, dentro de uma transação. Duas transações no mesmo Seat geram `WriteConflict`, e a perdedora recebe `409`. |
| 2. Tudo ou nada | Se o update altera menos Seats do que o pedido, a transação é desfeita. |
| 3. Reenvio idempotente | A Idempotency Key é gravada na mesma transação, como primeira escrita; um reenvio simultâneo esbarra nela e recebe `409 IDEMPOTENCY_KEY_IN_PROGRESS`. |
| 4. Edições concorrentes | `PATCH` com `If-Match`, como escrita condicional à Version; entre várias edições, exatamente uma vence. |
| 5. Nada fica PENDING para sempre | Toda mudança parte de `PENDING` (compare-and-set). Falhas temporárias são repetidas e depois cancelam; a Hold expiration cancela o que passar de `HOLD_TTL_SECONDS`, mesmo com a fila fora do ar. |

## Decisões, alternativas e trade-offs

Cada decisão tem um ADR curto, com as alternativas consideradas e as consequências. As principais:

| Decisão | Por quê, e o que ficou de fora | ADR |
|---|---|---|
| **RabbitMQ** como fila | Ack manual, reentrega quando o worker cai e dead-letter para retry e DLQ sem código próprio, em imagem leve. Fora: Kafka (pesado, sem retry por mensagem), Redis Streams e NATS (reentrega, retry e DLQ à mão), Azure Service Bus (precisa de emulador e SQL Server). | [0001](docs/adr/0001-rabbitmq-como-fila.md) |
| **Observabilidade em componentes separados** | Cada peça tem limite de memória e retenção próprios, dá para derrubar e explicar uma a uma ao vivo, e o desenho é o da plataforma de produção que já usamos. Fora: a imagem tudo-em-um `otel-lgtm`. Custo: mais arquivos de configuração. | [0002](docs/adr/0002-observabilidade-em-componentes-separados.md) |
| **MongoDB em replica set de um nó** | Transação com vários documentos exige oplog, e o oplog só existe em replica set. O PostgreSQL resolveria igualmente bem; o MongoDB é obrigatório no desafio. Custo: sem redundância. | [0003](docs/adr/0003-mongodb-em-replica-set-de-um-no.md) |
| **Hexagonal com DDD pragmático** | As regras testam sem infraestrutura. Interface só em fronteira real (banco, fila, relógio, gateway), nenhum arquivo sem responsabilidade. Fora: as camadas padrão do NestJS, que misturam regra, framework e banco. | [0004](docs/adr/0004-hexagonal-com-ddd-pragmatico.md) |
| **Seats em coleção própria** | Só há disputa quando duas pessoas querem o mesmo Seat. Fora: Seats embutidos no Event (todo Hold escreveria no mesmo documento) e lock distribuído. Custo: criar um Event insere até 2.600 documentos, e os contadores são agregados a cada consulta. | [0005](docs/adr/0005-seats-em-colecao-propria.md) |
| **Idempotency Key na transação da reserva** | Sem estado "em processamento": se a réplica cair no meio, o banco desfaz tudo e o reenvio vale como a primeira tentativa. Fora: chave reservada antes, com lease. | [0006](docs/adr/0006-idempotency-key-na-transacao-da-reserva.md) |
| **Outbox com relay por polling no worker** | A mensagem nunca se perde, e a API não depende do RabbitMQ. Fora: change streams (dois caminhos em vez de um), relay na API e publicação direta da requisição (sem transação que cubra os dois). Custo: um pouco de latência. | [0007](docs/adr/0007-relay-do-outbox-por-polling-no-worker.md) |
| **Retry e DLQ em filas clássicas; expiração por varredura** | Uma fila por degrau de backoff, TTL no teto absoluto desde o `createdAt`. Fora: filas quorum (sem ganho em um nó) e mensagem atrasada (falharia com a fila fora do ar). | [0008](docs/adr/0008-retry-dlq-e-hold-expiration.md) |
| **Monorepo npm workspaces** | A fronteira do núcleo é garantida pela estrutura, não só pelo lint. Fora: Nx e Turborepo, que quatro pacotes não pedem. | [0009](docs/adr/0009-monorepo-com-npm-workspaces.md) |
| **Sessão da transação implícita** | As portas não carregam um detalhe de persistência; três proteções cobrem o risco de esquecer a sessão. | [0010](docs/adr/0010-sessao-da-transacao-implicita.md) |
| **Migrations e seed em um serviço** | Histórico das mudanças e um único executor, em vez de todas as réplicas criando índices. | [0011](docs/adr/0011-migrations-e-seed-em-servico-proprio.md) |
| **Um trace por Reservation, através da fila** | A história inteira numa tela do Tempo. A Hold expiration abre um trace próprio, ligado ao original. | [0012](docs/adr/0012-um-trace-por-reservation-atraves-da-fila.md) |
| **Três dashboards** | Visão geral numa tela, Requisições e Transações, cada um para uma pergunta. | [0013](docs/adr/0013-tres-dashboards-no-grafana.md) |
| **Compose autossuficiente, limite só de memória** | Sobe de um clone limpo, e é também o ambiente de desenvolvimento. Com 2 vCPUs, uma cota de CPU só estrangularia quem está ocupado. | [0014](docs/adr/0014-compose-autossuficiente-com-limites-de-memoria.md) |

Também escolhidos: Node 24 LTS e NestJS 11 (o 12 não tem instrumentação do OpenTelemetry), o driver nativo `mongodb` sem ORM, `amqplib` direto atrás de uma porta e `mongo:8.0.38` fixado pelo digest (as versões anteriores têm falha de inicialização em kernels recentes do Linux). A pesquisa de versões está na [issue #3](https://github.com/justgu1/seat-reservation/issues/3).

## Limitações conhecidas

- **Sem alta disponibilidade.** MongoDB de um nó: perder o container é perder o banco até ele voltar. O RabbitMQ e a observabilidade também têm uma instância.
- **Sem autenticação.** Por isso a Idempotency Key é global: dois clientes que escolham a mesma chave colidem. Use um UUID.
- **Sem rate limit**, de propósito: o k6 trata `429` como falha.
- **A Hold expiration e o relay dependem de um worker no ar.** Sem nenhum, nada é publicado nem expira até um voltar.
- **O gateway pode ser chamado duas vezes** em entregas simultâneas ou depois de uma queda; só um resultado é gravado. Um gateway real receberia o `reservationId` como chave de idempotência, e uma aprovação descartada pediria estorno.
- **A DLQ não é reprocessada sozinha**: serve para inspeção.
- **Os contadores de um Event são calculados a cada consulta** a partir dos Seats; é correto por construção, mas custa uma agregação.
- **O Tempo roda em modo monolítico**, indicado para testes e instalações pequenas, não para produção.
- **O limite de 2 vCPUs não é simulado no CI.** A medição final é feita à mão, com o `load.js`, num Codespace de 2 cores.
- **Os valores padrão** (retries, prefetch, `HOLD_TTL_SECONDS`, intervalos) são iniciais e são validados nos testes e no k6.

## O que faria com mais tempo

- MongoDB com três nós, autenticação e a Idempotency Key escopada por cliente.
- Reprocessamento controlado da DLQ e idempotência no gateway.
- Change streams para o relay, mantendo o polling como reforço.
- Paginação do mapa de assentos e um limite de reservas por pessoa.
- Deploy em Kubernetes, com o mesmo desenho de observabilidade.
- Rodar os cenários do k6 no CI sob o limite real de CPU e memória.

## Como usei IA

Usei o **Claude Code** (Anthropic), em terminal, durante todo o desafio. O que decidi e o que a ferramenta fez:

- **Planejamento.** Conduzi o planejamento como uma sequência de entrevistas ("grilling") e pesquisas, cada uma virando uma issue e, depois, um ADR. A ferramenta propunha opções e alternativas; **as decisões foram minhas**, e cada uma está registrada com o que ficou de fora. A pesquisa de versões e de imagens foi delegada a um subagente, com fontes citadas e o que não foi verificado marcado.
- **Protótipo.** Um protótipo do dashboard, com dados simulados, serviu para escolher o layout antes de implementar.
- **Specs e tickets.** As specs ([`docs/specs/`](docs/specs)) e os tickets de implementação foram sintetizados dos ADRs, do contrato e dos cenários do k6, e revisados por mim antes de qualquer código.
- **Implementação.** Cada ticket é feito test-first (um teste, uma implementação, repetir), nas costuras combinadas de antemão, com o `quality` rodando a cada passo.
- **Revisão.** Cada ticket passa por duas revisões independentes, feitas por subagentes: uma contra os padrões do repositório e outra contra a spec. Na primeira entrega isso pegou erros que eu não tinha visto, como o lint rodando antes do build (passaria na minha máquina e quebraria o CI) e um health check que podia ficar pendurado com a conexão aberta.
- **Medir antes de afirmar.** Várias conclusões iniciais da ferramenta mudaram quando medidas: por exemplo, a janela entre o `up -d` e o nginx aceitar conexões só apareceu em subidas do zero, e o `npm prune` que travava o build só travava no sistema de arquivos em camadas do container.

Tudo o que está aqui eu li, e consigo explicar e alterar.

## Mapa do repositório

| Caminho | O quê |
|---|---|
| `apps/api`, `apps/worker` | os dois processos |
| `packages/core`, `packages/infra` | regras do domínio; adaptadores e configuração |
| `compose.yaml`, `Dockerfile`, `infra/` | a stack (o nginx e, depois, a observabilidade) |
| `docs/adr/` | decisões, uma por arquivo |
| `docs/specs/` | o que cada parte entrega, com histórias de usuário e decisões de teste |
| `GLOSSARY.md` | os termos do domínio |
| `TARGET.md`, `openapi.yaml`, `k6/`, `scripts/` | o enunciado, o contrato e os cenários de avaliação |
