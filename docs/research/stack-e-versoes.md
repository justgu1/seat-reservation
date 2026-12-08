# Stack e versões das bibliotecas

Pesquisa do ticket #3. Data da pesquisa: 2026-12-08. Todas as versões abaixo foram conferidas no registro npm, no Docker Hub ou nas releases do GitHub nesse dia. Onde um fato é inferência minha, e não texto de uma fonte, está marcado como **(inferência)**. O que não consegui verificar está na seção final.

Regra usada para versões: a mais nova estável que tenha pelo menos duas semanas de publicação (corte: 2026-11-24). Para as imagens Docker a regra é do ticket; para pacotes npm usei a mesma regra por prudência.

## Resumo das recomendações

| Item | Recomendação |
|---|---|
| Node.js | 24.x LTS (imagem `node:24.22.2-slim`) |
| NestJS | **11.2.11** (`@nestjs/*`), não 12, por causa do OpenTelemetry (ver item 1) |
| TypeScript | 5.9.3 |
| MongoDB | driver nativo `mongodb` **7.9.1**, sem Mongoose |
| AMQP | `amqplib` **2.4.1** direto, com um adaptador fino; sem `amqp-connection-manager` nem `@golevelup/nestjs-rabbitmq` |
| OpenTelemetry | `@opentelemetry/sdk-node` **0.301.2** + instrumentações escolhidas à mão (http, express, mongodb, amqplib, pino) |
| Logs | `pino` 10.4.0 + `nestjs-pino` 5.3.2 + `@opentelemetry/instrumentation-pino` 0.71.0 |
| Testcontainers | `testcontainers` + `@testcontainers/mongodb` **12.2.2** (imagem `mongo:8.0.34`) |

Imagens Docker:

| Imagem | Tag | Publicada no Docker Hub |
|---|---|---|
| `mongo` | `8.0.34` (ver pegadinha do kernel) | 2026-10-27 |
| `rabbitmq` | `4.4.0-management` | 2026-11-12 |
| `nginx` | `1.30.7-alpine` | 2026-11-20 |
| `otel/opentelemetry-collector-contrib` | `0.165.0` | 2026-11-07 |
| `prom/prometheus` | `v3.13.5` (LTS) | 2026-10-21 |
| `grafana/loki` | `3.7.10` | 2026-11-13 |
| `grafana/tempo` | `3.1.1` | 2026-10-21 |
| `grafana/grafana` | `13.3.1` | 2026-11-10 |
| `node` (app) | `24.22.2-slim` | 2026-11-05 |

---

## 1. NestJS, Node e TypeScript

### Node LTS

- Em 2026-12-08, o Node 26 ("Lithium") é Active LTS desde 2026-10-28; o Node 24 ("Krypton") está em Maintenance LTS desde 2026-10-20, com fim de suporte em 2028-04-30; o Node 22 acaba em 2027-04-30. Fonte: [nodejs/Release schedule.json](https://raw.githubusercontent.com/nodejs/Release/main/schedule.json).
- A tabela de compatibilidade do driver MongoDB lista Node 24, 22 e 20 para o driver 7.x e **não lista o Node 26**. Fonte: [Compatibilidade do driver Node.js](https://www.mongodb.com/docs/drivers/node/current/compatibility/).
- As instrumentações do OpenTelemetry exigem Node `>=22.15.0` e o `testcontainers` 12.2.2 exige `>= 22.22` (campo `engines` no [registro npm](https://registry.npmjs.org/testcontainers/12.2.2)).

**Recomendação: Node 24.x** (imagem `node:24.22.2-slim`, publicada em 2026-11-05; a `24.22.3-slim` só completa duas semanas hoje à tarde). Motivo: é a única LTS com suporte declarado pelo driver MongoDB e com 3+ semanas de tag estável; o Node 26 funciona provavelmente, mas não está na tabela do driver **(inferência)**. Fixar a versão no `engines` e no Dockerfile.

### Versão do NestJS

- Última da linha 12: `@nestjs/core` 12.6.3 (2026-11-26); a mais nova com 2+ semanas é **12.6.0** (2026-11-20). Fonte: [registro npm @nestjs/core](https://registry.npmjs.org/@nestjs/core).
- Última da linha 11: 11.2.12 (2026-11-25); a mais nova com 2+ semanas é **11.2.11** (2026-11-18). Mesma fonte.
- Nest 12 exige Node 20.19+ (ou 22.12+). Todos os pacotes core viraram **ESM**. O Jest só carrega esses pacotes ESM no Node 24.9+. O `@nestjs/schematics` 12 exige TypeScript 6. O Express passa a drenar as requisições em andamento no desligamento, e a ordem dos hooks de ciclo de vida muda (agora por nível da hierarquia de componentes). Fonte: [Guia de migração do NestJS](https://docs.nestjs.com/migration-guide).

**A pegadinha que decide a versão: OpenTelemetry com Nest 12.**

- `@opentelemetry/instrumentation-nestjs-core` (0.72.1 e 0.73.1) declara suporte a `@nestjs/core >=4.0.0 <12`. Não instrumenta o Nest 12. O suporte ao 12 foi adicionado e depois **revertido** em 2026-10-15 (por quebrar builds com bundler), e ainda não voltou. Fontes: [README do pacote](https://registry.npmjs.org/@opentelemetry/instrumentation-nestjs-core), [PR de reversão #3836](https://github.com/open-telemetry/opentelemetry-js-contrib/pull/3836), [issue #3732](https://github.com/open-telemetry/opentelemetry-js-contrib/issues/3732).
- Mesmo numa app CommonJS, o `@nestjs/platform-express` 12 é ESM e importa o `express` por `import`; sem o loader hook do OpenTelemetry, `instrumentation-express` não faz patch, e os spans HTTP perdem `http.route` (ficam só `GET`/`POST`). A correção é iniciar com `node --experimental-loader=@opentelemetry/instrumentation/hook.mjs --require ./telemetry.js app.js`. Fonte: [doc/esm-support.md](https://raw.githubusercontent.com/open-telemetry/opentelemetry-js/main/doc/esm-support.md) e [issue #3834](https://github.com/open-telemetry/opentelemetry-js-contrib/issues/3834).
- O próprio doc do OpenTelemetry avisa que a recomendação do loader vai mudar para `module.register(...)` no futuro (mesma fonte), ou seja, é um ponto instável.

**Recomendação: NestJS 11.2.11** (`@nestjs/common`, `core`, `platform-express`, `testing`), `@nestjs/cli` 11.0.24, `@nestjs/schematics` 11.1.0, `@nestjs/config` 12.1.1 (aceita Nest 11 e 12; peer `^11.0.0 || ^12.0.0`), `@nestjs/terminus` 12.2.0 (idem). Em compensação, a stack de observabilidade (parte central do desafio) funciona sem gambiarra e com spans de controller. **Alternativa**, se o time preferir a versão "atual": Nest 12.6.0 + TypeScript 6.0.3 + Node 24.9+, aceitando (a) o loader experimental e (b) ficar sem os spans `Controller.método` do Nest (os spans HTTP/Express continuam). Reavaliar quando a `instrumentation-nestjs-core` voltar a declarar suporte ao 12.

### TypeScript

- A tag `latest` do TypeScript é a 7.0.2 (2026-07-08), mas o Nest 12 pede TS 6. Última 5.x: **5.9.3**; última 6.x: 6.0.3 (2026-04-16). Fonte: [registro npm typescript](https://registry.npmjs.org/typescript).
- `@nestjs/schematics` 11.1.0 aceita `typescript >=4.8.2` (peer, [registro](https://registry.npmjs.org/@nestjs/schematics/11.1.0)). **Recomendação: TypeScript 5.9.3** com Nest 11. Não usar o TS 7 (a compatibilidade com o ecossistema não foi verificada).

### Desligamento gracioso (`enableShutdownHooks`)

- Os hooks `onModuleDestroy`, `beforeApplicationShutdown` e `onApplicationShutdown` só rodam com `app.close()` explícito ou, para sinais como `SIGTERM`, **se** `app.enableShutdownHooks()` foi chamado no bootstrap. Está desligado por padrão porque registra listeners (consome memória e gera aviso de "too many listeners" se houver várias apps no mesmo processo). Fonte: [Lifecycle events, docs do NestJS](https://docs.nestjs.com/fundamentals/lifecycle-events) (via Context7, `/nestjs/docs.nestjs.com`).
- Ordem: `onModuleDestroy` (após o sinal) → `beforeApplicationShutdown` (depois que todos os `onModuleDestroy` resolveram; em seguida as conexões são fechadas) → `onApplicationShutdown`. Mesma fonte.
- Desenho sugerido para o worker **(inferência)**: no `onModuleDestroy`, cancelar o consumer (`channel.cancel(consumerTag)`), esperar as mensagens em andamento terminarem (ack/nack), e só então fechar canal e conexão em `onApplicationShutdown`. No compose, `stop_grace_period` maior que o pior tempo de processamento (o worker simula até `PAYMENT_MAX_LATENCY_MS`, padrão 1500 ms).
- Em testes, não chamar `enableShutdownHooks()` em várias apps no mesmo processo (aviso de listeners).

---

## 2. MongoDB: driver nativo × Mongoose

**Recomendação: driver nativo `mongodb` 7.9.1** (2026-11-19; a 7.10.0 é de 2026-12-03, ainda sem 2 semanas). Fonte da versão: [registro npm mongodb](https://registry.npmjs.org/mongodb). O driver 7.x exige Node 20.19+ e é totalmente compatível com MongoDB Server 8.0 e 9.0 (a partir da 7.6): [tabela de compatibilidade](https://www.mongodb.com/docs/drivers/node/current/compatibility/).

### Transações e retry

- `session.withTransaction(fn)` abre a transação, roda o callback e faz o commit; se o erro tiver o rótulo `TransientTransactionError`, aborta e **repete o callback inteiro**; erros de commit com `UnknownTransactionCommitResult` repetem só o commit. O callback pode portanto rodar várias vezes (tem de ser idempotente e sem efeito colateral fora do banco). Fontes: [documentação do manual do MongoDB (callback API)](https://www.mongodb.com/docs/manual/core/transactions-in-applications/) e o código do driver em [`src/sessions.ts`](https://github.com/mongodb/node-mongodb-native/blob/main/src/sessions.ts).
- O driver 7.x aplica **backoff exponencial com jitter** entre as tentativas (inicial 5 ms, máximo 500 ms, fator 1,5) e um teto de **120 s** no total (`MAX_TIMEOUT`). Fonte: `src/sessions.ts` acima. Isso ajuda diretamente em disputa por assentos (conflitos de escrita viram retries com espera).
- Cada operação dentro do callback **precisa receber `{ session }`**; sem isso ela sai da transação. Não usar `Promise.all` dentro da transação (comportamento indefinido). Se o código capturar um erro do banco e não o relançar, o driver pode repetir a transação indefinidamente. Fonte: [docs do ClientSession 7.7](https://github.com/mongodb/node-mongodb-native/blob/main/docs/7.7/classes/ClientSession.html).
- Desde o driver 6.0, `withTransaction` devolve o valor retornado pelo callback. Fonte: [CHANGES_6.0.0.md](https://github.com/mongodb/node-mongodb-native/blob/main/etc/notes/CHANGES_6.0.0.md).
- Limites do servidor: uma transação deve durar menos de 60 s por padrão (`transactionLifetimeLimitSeconds`), e espera no máximo 5 ms por locks (`maxTransactionLockRequestTimeoutMillis`), abortando se não conseguir. Um conflito entre transações é abortado pelo servidor. Fonte: [Production considerations](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/). Que o conflito de escrita (`WriteConflict`) chegue ao driver com o rótulo `TransientTransactionError` (e portanto seja repetido) é o comportamento padrão da API de callback **(inferência: as páginas lidas não citam o rótulo para esse erro específico; confirmar no teste de concorrência)**.

### Mongoose × driver nativo

- Mongoose 9.13.1 (2026-11-24) também funciona: `connection.transaction()` chama `session.withTransaction()` por baixo, repete em erro transitório e reinicia o estado dos documentos ao abortar; com `transactionAsyncLocalStorage` ele injeta a `session` sozinho. Fonte: [docs do Mongoose, Transactions](https://mongoosejs.com/docs/transactions.html) e [API de Connection](https://mongoosejs.com/docs/api/connection.html) (via Context7).
- Por que **não** Mongoose aqui: (1) a decisão do ADR 0004 é domínio em TypeScript puro; schemas e documentos do Mongoose tendem a vazar para o domínio, e o driver nativo só aparece dentro dos adaptadores. (2) Os acessos críticos são `findOneAndUpdate`/`updateMany` com filtro condicional e `insertOne` em transação, que o driver nativo expõe diretamente e sem camada de mudança de estado. (3) Uma dependência a menos. As duas últimas razões são **inferências**; a primeira vem do [ADR 0004](../adr/0004-hexagonal-com-ddd-pragmatico.md). O que se perde: validação por schema (cobrir com validação no domínio/DTO) e `populate` (não necessário).
- Se algum dia for preciso Mongoose, o `@nestjs/terminus` 12 e o `@nestjs/mongoose` já têm integração; não é o caso aqui.

### Pegadinha de replica set de um nó (ADR 0003)

Para o app, em outro container, o membro do replica set precisa ter um host resolvível pelos clientes (por exemplo `mongo:27017` no `rs.initiate`); um `rs.initiate()` sem argumentos usa o hostname do container, que não resolve fora dele **(inferência; o `MongoDBContainer` do Testcontainers contorna usando `directConnection: true`, ver item 5)**. Usar `mongodb://mongo:27017/?replicaSet=rs0` no compose.

---

## 3. Cliente AMQP

**Recomendação: `amqplib` 2.4.1** (2026-11-22), usado diretamente atrás de uma porta do domínio (um adaptador de publicação e um de consumo). Fonte da versão: [registro npm amqplib](https://registry.npmjs.org/amqplib).

### O que mudou no `amqplib` (importante: o conhecimento antigo está desatualizado)

- O `amqplib` agora tem **recuperação de conexão nativa** (opt-in): `amqplib.connect(url, { recovery: { initialDelay, maxDelay, factor, jitter, maxRetries, async setup(model) {...} } })`. O `setup` roda depois de cada conexão e reconexão, e é onde se recriam topologia e consumers; eventos `connect`/`disconnect`; ainda é obrigatório registrar um listener de `error` (sem ele o processo cai mesmo com a recuperação ligada). Fonte: [README do amqplib, "Opt-in recovery"](https://raw.githubusercontent.com/amqp-node/amqplib/main/README.md) e [CHANGELOG](https://raw.githubusercontent.com/amqp-node/amqplib/main/CHANGELOG.md) (recuperação introduzida na 1.1.0, 2026-05-09; 2.0.0 em 2026-05-10).
- A recuperação é recente e teve correções relevantes (2.4.1 corrige conexão perdida durante o `setup`; 2.4.3 corrige `close()` que nunca resolvia). Fonte: CHANGELOG acima. Por isso fixar em 2.4.1 e testar o cenário de queda do broker no `chaos.sh`.
- Quebra da 2.0.0: `heartbeat: 0` passou a **desligar** os heartbeats. Só é um problema se alguém passar `0`.
- O RabbitMQ 4.1+ só é compatível com `amqplib` 0.10.7 ou mais novo (README). A 2.4.1 atende.
- A 2.4.2 (2026-11-25) corrige um problema de desempenho quadrático ao processar frames incompletos (GHSA-87x3-r7m4-7rm7), que exige um servidor malicioso; a tag completa duas semanas em 2026-12-09, então vale subir para a 2.4.2 logo depois.

### Requisitos do desafio, mapeados

| Requisito | Como fica com `amqplib` | Fonte |
|---|---|---|
| Ack manual | `channel.consume(queue, cb)` com `noAck: false` (padrão); `ack`, `nack(msg, false, requeue)`, `reject`. Ack duplicado ou em mensagem sem necessidade quebra o canal | [API de canal](https://amqp-node.github.io/amqplib/channel_api.html) |
| Prefetch | `channel.prefetch(n)` vale **por consumer** desde o RabbitMQ 3.3; o `global` foi descontinuado no 4.0. Usar `prefetch(N)` baixo (ex.: 5 a 10) no worker | mesma |
| Publisher confirms | `createConfirmChannel()` + callback do `publish`/`sendToQueue`, ou `waitForConfirms()` (rejeita no primeiro erro; o canal continua usável) | mesma |
| Cancelamento gracioso | `channel.cancel(consumerTag)` devolve uma resposta quando não chegam mais mensagens; entre o pedido e a resposta ainda podem chegar mensagens, então esperar as em andamento antes de fechar. Se o broker cancelar o consumer, o callback recebe `null` | mesma |
| Reconexão | `recovery` nativo (acima) | README |

### Comparação

| Opção | Versão | Avaliação |
|---|---|---|
| `amqplib` direto | 2.4.1 | **Escolhida.** Menos camadas; reconexão nativa; fácil de esconder atrás de uma porta (ADR 0004); API de cancelamento/ack explícita; a instrumentação do OTel mira o `amqplib` diretamente |
| `amqp-connection-manager` | 5.0.1 (2026-10-17; exige Node 22+; peer `amqplib: *`) | Boa alternativa madura: reconecta, **enfileira publicações em memória** enquanto desconectado e devolve uma Promise confirmada no `publish`; reexecuta funções `setup` a cada reconexão. Contra: a camada extra de buffer em memória é redundante com o outbox do ADR 0003, e não verifiquei a compatibilidade dele com `amqplib` 2.x (peer `*`, mas desenvolvido contra a 0.10) |
| `@golevelup/nestjs-rabbitmq` | 9.1.2 (2026-11-08; 9.3.0 é de hoje) | **Descartada.** Handlers por decorador (`@RabbitSubscribe`) acoplam o consumo ao framework, contra o ADR 0004. O ack é **automático** quando o handler retorna e o padrão em erro é `REQUEUE` (risco de loop infinito); retry com backoff precisa ser montado por fora. Depende de `amqplib ^0.10.9` e `amqp-connection-manager ^5.0.0` (versão antiga do `amqplib` própria). Reconexão só com `connectionInitOptions: { wait: false }` |

Fontes das duas últimas linhas: [README do amqp-connection-manager](https://raw.githubusercontent.com/jwalton/node-amqp-connection-manager/master/README.md), [docs do golevelup](https://golevelup.github.io/nestjs/modules/rabbitmq.html) (via Context7) e dependências no [registro npm](https://registry.npmjs.org/@golevelup%2fnestjs-rabbitmq/9.1.2).

### Notas de RabbitMQ para o desenho de retry/DLQ (ADR 0001)

- Em filas quorum, o `x-delivery-limit` padrão é **20** desde o 4.0; ao estourar, a mensagem é descartada ou vai ao dead-letter exchange, se houver. Um nó só não dá tolerância a falhas (`x-quorum-initial-group-size` precisa ser 1 num único nó, **inferência** da regra de tamanho do grupo). Dead-letter `at-least-once` exige `overflow: reject-publish` e a feature flag de streams. Fonte: [Quorum queues](https://www.rabbitmq.com/docs/quorum-queues). Para este desafio, filas clássicas duráveis com `x-message-ttl` + DLX para o backoff são suficientes e mais simples **(inferência)**.
- O RabbitMQ 4.4 permite mensagens atrasadas em filas quorum (header `x-opt-delivery-time`), que poderiam substituir o backoff por TTL+DLX. Fonte: [release 4.4.0](https://github.com/rabbitmq/rabbitmq-server/releases/tag/v4.4.0). Não recomendo para este escopo: o ADR já fixa DLX, e isso exigiria filas quorum num nó só.

---

## 4. OpenTelemetry para Node

### Estado do SDK

- Traces e métricas: **Stable**. Logs: **Development**. Fonte: [OpenTelemetry JS](https://opentelemetry.io/docs/languages/js/). Os pacotes experimentais (`sdk-node`, exporters OTLP, `instrumentation-http`) estão na série 0.30x; a API é `@opentelemetry/api` 1.10.0.
- Versões (todas com 2+ semanas, [registro npm](https://registry.npmjs.org/@opentelemetry/sdk-node)): `@opentelemetry/api` **1.10.0**; `@opentelemetry/sdk-node` **0.301.2**; `@opentelemetry/exporter-trace-otlp-http`, `exporter-metrics-otlp-http`, `exporter-logs-otlp-http` e `instrumentation-http` **0.301.2**; `@opentelemetry/instrumentation-mongodb` **0.78.0**; `@opentelemetry/instrumentation-amqplib` **0.72.0**; `@opentelemetry/instrumentation-pino` **0.71.0**. Todas exigem Node `>=22.15.0`; o `sdk-node` pede `@opentelemetry/api` `>=1.10.0 <1.11.0`.
- Instalar as instrumentações **individualmente** em vez do metapacote `@opentelemetry/auto-instrumentations-node` (0.83.1): carrega dezenas de instrumentações que não usamos, e houve um problema (#3824) em builds com bundler causado por ele. A recomendação de usar o metapacote só quando o tamanho não importa vem dos próprios READMEs; a escolha por instrumentações individuais é **inferência**. Fonte do #3824: [PR #3836](https://github.com/open-telemetry/opentelemetry-js-contrib/pull/3836).
- O SDK tem de iniciar antes do código da app (`--require ./telemetry.js`, ou `--import` se for ESM). Fonte: [doc/esm-support.md](https://raw.githubusercontent.com/open-telemetry/opentelemetry-js/main/doc/esm-support.md) e [Getting started](https://opentelemetry.io/docs/languages/js/getting-started/nodejs/).
- No desligamento, chamar `sdk.shutdown()` para descarregar o que estiver em buffer (os READMEs usam `process.once('beforeExit', ...)`; no Nest, fazer isso no `onApplicationShutdown`, **inferência**).

### Instrumentações

| Alvo | Pacote | Suporta | Observações |
|---|---|---|---|
| HTTP / Express | `instrumentation-http` + `instrumentation-express` | Express do Nest | Com Nest 12 precisa do loader (ver item 1). Com Nest 11 funciona só com `--require` |
| Nest | `instrumentation-nestjs-core` 0.72.1 | `@nestjs/core >=4.0.0 <12` | Spans `Create Nest App`, `<Controller>.<método>` e `<método>`. **Não suporta Nest 12** |
| MongoDB | `instrumentation-mongodb` 0.78.0 | `mongodb >=3.3.0 <8` (cobre o 7.9.1) | `requireParentSpan` é `true` por padrão (sem span pai não cria span); `enhancedDatabaseReporting` anexa parâmetros e resultados aos spans (cuidado com dados sensíveis). Spans por comando, não um span por transação **(inferência)**: criar um span manual em volta do `withTransaction` |
| AMQP | `instrumentation-amqplib` 0.72.0 | `amqplib >=0.5.5 <3` (cobre 2.4.1) | Por padrão, o span de consumo **continua o trace do produtor**, portanto o contexto viaja nos headers da mensagem; `useLinksForConsume: true` troca por links, como a spec de mensageria. Hooks `publishHook`, `publishConfirmHook`, `consumeHook`, `consumeEndHook`. `consumeTimeoutMs` (padrão 1 min) fecha o span se não houver ack |
| Logs | `instrumentation-pino` 0.71.0 | `pino >=5.14.0 <11` (cobre 10.4.0) | Injeta `trace_id`, `span_id`, `trace_flags` em cada log dentro de um span e também **envia** os logs ao SDK de logs (precisa de `logRecordProcessors`; sem provider é no-op). Opções `disableLogSending`, `disableLogCorrelation`, `logKeys`, `logHook` |

Fontes: READMEs no registro npm ([amqplib](https://registry.npmjs.org/@opentelemetry/instrumentation-amqplib), [mongodb](https://registry.npmjs.org/@opentelemetry/instrumentation-mongodb), [pino](https://registry.npmjs.org/@opentelemetry/instrumentation-pino), [nestjs-core](https://registry.npmjs.org/@opentelemetry/instrumentation-nestjs-core)).

### Propagação em AMQP

A instrumentação do `amqplib` cuida da injeção e extração dos headers no `publish` e no `consume` (confirmado pelo comportamento de "consume continua o trace do produtor"). Isso só vale para o `amqplib` instrumentado: o código que publicar fora dele (ou um adaptador que reutilize um canal antes de o SDK iniciar) perde o contexto. Garantir que o `telemetry.js` seja carregado antes de qualquer `require('amqplib')`. Para o outbox (ADR 0003): o publicador do outbox roda **fora** do request original, então o trace só continua se o contexto for salvo no documento do outbox (ex.: `traceparent`) e restaurado no momento da publicação **(inferência)**.

### Logs JSON com trace_id

- `pino` 10.4.0 e `nestjs-pino` 5.3.2 (2026-11-17; peers `pino ^10`, `pino-http ^11.0.0`, Nest `^11.0.8 || ^12.0.2`; exige Node `>=22.12`). Fonte: [registro npm](https://registry.npmjs.org/nestjs-pino).
- Duas formas de levar logs ao Loki: (a) log em stdout e o Collector lê o arquivo (precisa de coletor de logs de container); (b) `instrumentation-pino` envia os logs ao SDK, que exporta OTLP para o Collector, que manda ao Loki por `/otlp`. O doc do OTel menciona também `pino-opentelemetry-transport` como alternativa. **Recomendação: (b) mais logs em stdout** (um nível de depuração local), sem coletor de arquivos. Fonte: README do `instrumentation-pino` acima.

---

## 5. Testcontainers para MongoDB em replica set

**Recomendação: `testcontainers` 12.2.2 e `@testcontainers/mongodb` 12.2.2** (2026-11-19; 20 dias). Exigem Node `>= 22.22` (registro npm). Instalar como `devDependencies`.

- O `MongoDBContainer` **já sobe um replica set de um nó**: inicia com `--replSet rs0`, usa um healthcheck que executa `rs.initiate()` de forma idempotente e espera o nó virar primário. Credenciais são opcionais (com `withUsername`/`withPassword` usa um keyFile). Fonte: [código-fonte do módulo](https://raw.githubusercontent.com/testcontainers/testcontainers-node/main/packages/modules/mongodb/src/mongodb-container.ts).
- A `getConnectionString()` devolve `mongodb://host:portaMapeada` **sem** `directConnection`; o exemplo oficial passa `{ directConnection: true }` ao cliente. Sem isso o driver tenta descobrir os membros pelo hostname interno do container e falha **(inferência)**. Fonte: [docs do módulo](https://node.testcontainers.org/modules/mongodb/).
- Passar a mesma imagem das compose, `new MongoDBContainer('mongo:8.0.34')`: o módulo decide `mongosh` × `mongo` olhando a tag da imagem (precisa ser parseável como semver).
- Pegadinhas: a suíte de integração com Docker é lenta; reutilizar um container por arquivo de teste ou por suíte e **limpar coleções** entre testes, em vez de subir um por teste. Para o teste de concorrência com 3 "réplicas", dá para usar 3 instâncias da app Nest no mesmo processo apontando para o mesmo container **(inferência)**; só lembrar de não chamar `enableShutdownHooks()` em todas (aviso de listeners).
- Runner de testes: Jest 30.5.2 (publicado em 2026-09-18). Com Nest 11 e `ts-jest` 29.4.15 (peer `typescript >=4.3 <7`, `jest ^29 || ^30`) não há restrição de ESM; com Nest 12, o Jest exige Node 24.9+ (ver item 1). Fontes: [registro npm](https://registry.npmjs.org/jest) e guia de migração do Nest.

---

## 6. Tags das imagens Docker

Datas do Docker Hub (`tag_last_pushed`, consultadas pela API em 2026-12-08). Um tag que seja reenviado pelo mantenedor (rebuild) renova essa data, então conferi também a data de lançamento no repositório ou no site oficial quando existe.

### MongoDB: `mongo:8.0.34`

- Tag `8.0.34` publicada em 2026-10-27 (release oficial: 2026-10-13). Fonte: [Docker Hub mongo](https://hub.docker.com/_/mongo) (API `hub.docker.com/v2/repositories/library/mongo/tags/8.0.34`) e [notas de release 8.0](https://www.mongodb.com/docs/manual/release-notes/8.0/).
- Existem as linhas 9.0 (9.0.8, de 2026-12-02), 8.3, 8.0 e 7.0. Ficar na 8.0: o driver 7.x é totalmente compatível, e a 9.0 é uma major recente.
- **Pegadinha forte, kernel do Linux:** com kernels Linux 6.19 a 7.0.13, o MongoDB 8.0.21+ **sai na inicialização** (as versões 8.0.0 a 8.0.20 travam depois de ~60 s e podem corromper dados). Nos kernels `7.0.0-XX-generic` do Ubuntu, as 8.0.21 a 8.0.36 também saem na inicialização mesmo com kernel 7.0.14+; é preciso a **8.0.37 ou mais nova**. O doc recomenda "rodar 8.0.37 ou mais nova". Fonte: [notas de release 8.0, Known issues](https://www.mongodb.com/docs/manual/release-notes/8.0/).
- **Conflito entre a regra das duas semanas e a recomendação do fabricante:** a 8.0.38 (release oficial de 2026-11-10) foi reenviada ao Docker Hub em 2026-12-02 (6 dias), e a 8.0.37 não existe no Hub (os números saltam). Então a única 8.0 que cumpre a regra hoje é a **8.0.34**, que tem esse problema nos kernels afetados. **Mitigação:** rodar `uname -r` no ambiente (Codespaces, WSL, VPS) antes; se o kernel estiver na faixa 6.19–7.0.13 (ou Ubuntu 7.0.0-XX), usar a 8.0.38 assim que completar duas semanas (**2026-12-16**) ou antes, se a regra puder ser relaxada. Fixar também o digest da imagem no compose.
- Config: `--replSet rs0 --bind_ip_all`, healthcheck idempotente com `rs.initiate({_id:"rs0",members:[{_id:0,host:"mongo:27017"}]})` **(inferência)**, sem autenticação no local para dispensar keyFile. O 8.0.30 passou a limitar o número de transações multi-documento ativas (SERVER-108215); com 3 réplicas e carga de k6, monitorar abortos.

### RabbitMQ: `rabbitmq:4.4.0-management`

- Publicada em 2026-11-12 (release oficial: 2026-10-19). A série 4.4 tem suporte da comunidade até 2027-07-31; a 4.3 só até 2027-01-31 (7 semanas) e as 4.1 e 4.0 já são só comerciais. A 4.4.1 (release 2026-11-16) só chegou ao Hub em 2026-12-02 (6 dias). Fontes: [release information](https://www.rabbitmq.com/release-information), [GitHub releases](https://github.com/rabbitmq/rabbitmq-server/releases), Docker Hub.
- Quebras da 4.4.0 que não nos afetam: headers `x-amqp-1.0-*` deixaram de ser interpretados; validação mais estrita do OIDC; o endpoint `GET /api/auth/hash_password/{password}` virou `POST`. Fonte: [release 4.4.0](https://github.com/rabbitmq/rabbitmq-server/releases/tag/v4.4.0).
- **Memória:** o limite padrão (`vm_memory_high_watermark`) é 60% da RAM detectada, e em contêineres o RabbitMQ nem sempre detecta o limite de cgroup; a recomendação do fabricante é configurar um **limite absoluto** (`RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS` ou `rabbitmq.conf`: `vm_memory_high_watermark.absolute = 512MB`, por exemplo). Fonte: [RabbitMQ, Memory](https://www.rabbitmq.com/docs/memory).
- Manter o plugin de management (por isso a tag `-management`), mas sem publicar a porta 15672 no host.

### nginx: `nginx:1.30.7-alpine`

- Publicada em 2026-11-20. A linha stable é a 1.30 (hoje 1.30.8, de 2026-11-25, 13 dias, e a mainline é a 1.31.10). Fontes: [nginx.org download](https://nginx.org/en/download.html), Docker Hub.
- **Pegadinha com 3 réplicas:** `proxy_pass` com nome de domínio é resolvido pelo nginx, e todos os endereços retornados são usados em round-robin ([ngx_http_proxy_module](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)). Com variável no `proxy_pass`, ele usa a diretiva `resolver` em tempo de execução; sem variável, a resolução acontece uma vez na subida (**inferência**, a página não detalha o momento). Por isso: usar `resolver 127.0.0.11 valid=10s;` e `set $upstream http://api:3000; proxy_pass $upstream;` para o nginx enxergar réplicas novas ou reiniciadas, ou subir o nginx depois da API. Validar com o `chaos.sh`.

### OpenTelemetry Collector: `otel/opentelemetry-collector-contrib:0.165.0`

- Publicada em 2026-11-07 (release no GitHub: 2026-11-07). A 0.166.0 saiu em 2026-11-24 (13 dias). Fonte: [opentelemetry-collector-releases](https://github.com/open-telemetry/opentelemetry-collector-releases/releases), Docker Hub.
- Usar a imagem **contrib** (a imagem core não tem `prometheusremotewrite`). O exporter `loki` não existe mais no contrib 0.165.0; enviar logs ao Loki com o exporter `otlphttp` para `http://loki:3100/otlp` ([Loki, OTLP](https://grafana.com/docs/loki/v3.7.x/send-data/otel/)). O doc do Loki escreve `oltp_http` nos trechos, o que parece erro de digitação: o nome certo do componente é `otlphttp`.
- Métricas para o Prometheus: ou o exporter `prometheusremotewrite` (beta; descarta métricas não cumulativas, e histogramas e summaries em formato não suportado; [README](https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/v0.165.0/exporter/prometheusremotewriteexporter)), ou `otlphttp` direto para `http://prometheus:9090/api/v1/otlp`. Ver Prometheus abaixo.
- Colocar `memory_limiter` como primeiro processador e `batch` por último (padrão da documentação do Collector, **inferência** sem fonte lida aqui), com `limit_mib` de uns 256 MiB dentro do orçamento de 7 GB.

### Prometheus: `prom/prometheus:v3.13.5`

- Publicada em 2026-10-21. A 3.13 é a **LTS atual** (lançada em 2026-07-01, suporte até 2027-07-31); as minors não-LTS (3.16.0, de 2026-11-05, é a mais recente com 2+ semanas) só recebem correções por 6 semanas. A 3.13.6 é de 2026-12-03. Fontes: [Prometheus release cycle](https://prometheus.io/docs/introduction/release-cycle/), [GitHub releases](https://github.com/prometheus/prometheus/releases), Docker Hub.
- Receber OTLP: `--web.enable-otlp-receiver` (desligado por padrão; endpoint `/api/v1/otlp/v1/metrics`; **sem autenticação**). Nenhum atributo de recurso é promovido a label por padrão; configurar `otlp.promote_resource_attributes` (`service.name`, `service.instance.id`, `service.namespace`). A tradução padrão é `UnderscoreEscapingWithSuffixes`. Com várias réplicas enviando lotes, `storage.tsdb.out_of_order_time_window: 30m` ajuda. Fonte: [Guia OpenTelemetry do Prometheus](https://prometheus.io/docs/guides/opentelemetry/).
- Para o caminho por remote write: `--web.enable-remote-write-receiver`.
- Limitar retenção e tamanho (`--storage.tsdb.retention.time=2d`, `--storage.tsdb.retention.size=1GB`) por causa do orçamento de disco/memória **(inferência)**.

### Loki: `grafana/loki:3.7.10`

- Publicada em 2026-11-13 (release: 2026-11-13). A 3.7.11 é de 2026-11-27 (11 dias). Há uma 4.0.0 em release candidate (rc.6, 2026-11-27): não usar. Fontes: [Loki releases](https://github.com/grafana/loki/releases), Docker Hub.
- **Modo single-binary:** alvo `all` (padrão do binário), `auth_enabled: false`, `common.replication_factor: 1`, ring em memória (`kvstore.store: inmemory`), `storage` em filesystem, schema **v13** com `store: tsdb`. A config oficial de exemplo é [`cmd/loki/loki-local-config.yaml`](https://github.com/grafana/loki/blob/v3.7.10/cmd/loki/loki-local-config.yaml). Os caminhos do exemplo estão em `/tmp/loki`; trocar por um volume (`/loki`) e dar permissão de escrita ao usuário da imagem (o Loki roda como UID 10001, **inferência**).
- **OTLP nativo:** endpoint `/otlp`, metadados estruturados ligados por padrão desde o Loki 3.0. Só um conjunto de atributos de recurso vira label de índice (`service.name`, `service.namespace`, `k8s.*`, ...), limite padrão de 15; pontos viram `_` (`service.name` vira `service_name`). O Loki não recomenda mais `k8s.pod.name` e `service.instance.id` como labels; ficam como metadados estruturados. Stack traces grandes (`exception.stacktrace`) podem estourar o limite de metadados estruturados (64 KB, 128 entradas por linha). Fonte: [Loki, OTLP](https://grafana.com/docs/loki/v3.7.x/send-data/otel/).
- Retenção só funciona com o compactor e `retention_enabled`; definir retenção curta (ex. 24 a 48 h) (**inferência**; não li a página de retenção). Memória: limitar o contêiner e medir; o Loki tem caches embutidos (`embedded_cache.max_size_mb: 100` no exemplo).

### Tempo: `grafana/tempo:3.1.1`

- Publicada em 2026-10-21 (release do GitHub: 2026-10-21). Fonte: [Tempo releases](https://github.com/grafana/tempo/releases), Docker Hub. O Tempo **não usa o prefixo `v`** nas tags do Docker Hub (`3.1.1`, não `v3.1.1`). A linha 2.10 ainda recebe correções (2.10.10), mas o 3.x é o atual.
- **O Tempo 3.0 mudou a arquitetura:** removeu os ingesters e a seção de configuração `ingester`, `compactor`, `ingester_client`; o modo distribuído passou a exigir uma fila compatível com Kafka. O modo **monolítico** (single-binary) continua suportado e **não usa Kafka**; o alvo `scalable-single-binary` foi removido e o `all` é compatível com o 3.0. A documentação dele diz que serve para "instalação local, testes ou implantações pequenas" e "não é recomendado para produção". Fontes: [Notas de release do Tempo 3.0](https://grafana.com/docs/tempo/latest/release-notes/v3-0/), [Deployment](https://grafana.com/docs/tempo/latest/setup/deployment/).
- Config de referência: o exemplo oficial [`example/docker-compose/single-binary`](https://github.com/grafana/tempo/tree/v3.1.1/example/docker-compose/single-binary) usa `command: "-target=all -config.file=/etc/tempo.yaml"`, receivers OTLP, backend `local` com `wal.path: /var/tempo/wal` e `local.path: /var/tempo/blocks`, e o `metrics_generator` com `remote_write` ao Prometheus (processors `span-metrics` e `service-graphs`). Isso exige `--web.enable-remote-write-receiver` no Prometheus (o exemplo oficial também liga `--enable-feature=exemplar-storage` e `native-histograms`).
- Em `overrides` do 3.0, o formato antigo "flat" faz o Tempo **recusar subir**: usar o formato aninhado (`overrides.defaults...`) ou `tempo-cli migrate overrides-config`. Fonte: notas de release 3.0.
- **Permissão de volume:** o processo roda como o usuário `tempo` (UID 10001); um bind mount de um diretório do host de propriedade do root precisa de `chown 10001:10001` (ou usar volume nomeado). Fonte: discussão da comunidade e PR do repositório, [PR grafana/tempo#3589](https://github.com/grafana/tempo/pull/3589) (não é guia oficial; validar na subida).
- Retenção: configurar `compaction`/retenção curta no 3.x (a configuração do compactor mudou para o backend scheduler/worker; consultar a migração `tempo-cli migrate config`). Limitar a memória do contêiner.

### Grafana: `grafana/grafana:13.3.1`

- Publicada em 2026-11-10. A 13.3.2 (2026-11-24) completa 14 dias hoje; a 13.3.3 e a 13.4.0 são de hoje. Fonte: [Grafana releases](https://github.com/grafana/grafana/releases), Docker Hub. Subir para a 13.3.2 se a regra aceitar "14 dias completos".
- Provisionar datasources (Prometheus, Loki, Tempo) e dashboards por arquivos em `/etc/grafana/provisioning` (como no exemplo do Tempo), e ligar Tempo ↔ Loki por `trace_id` nos datasources, para a demonstração de correlação **(inferência: configuração padrão, não verificada nesta pesquisa)**.
- Desligar telemetria e atualização automática em ambiente local: `GF_ANALYTICS_REPORTING_ENABLED=false`, `GF_ANALYTICS_CHECK_FOR_UPDATES=false` **(inferência)**.

### Orçamento de memória (2 vCPU, 7 GB)

Nenhuma das fontes lidas dá um consumo mínimo para Tempo 3.0, Loki ou Prometheus (o doc do Tempo diz expressamente que não especifica CPU/memória). Defina `mem_limit` por serviço no compose e meça com `docker stats` sob a carga do k6, ajustando o `memory_limiter` do Collector, a retenção do Prometheus e o cache do Loki. Para binários Go, `GOMEMLIMIT` um pouco abaixo do `mem_limit` evita OOM kill **(inferência, prática comum)**.

---

## Pontos não verificados (para a sessão principal)

1. Não rodei uma app Nest 12 ou 11 com OTel de ponta a ponta; as conclusões sobre o loader e as instrumentações vêm das issues, PRs e docs oficiais citadas.
2. Compatibilidade de `amqp-connection-manager` 5.0.1 com `amqplib` 2.x não foi testada.
3. Que `WriteConflict` em transação chega como `TransientTransactionError` e é repetido pelo `withTransaction`: as páginas do manual lidas não citam o rótulo para esse erro; confirmar no teste de concorrência.
4. Consumo de memória real de cada componente da observabilidade.
5. O kernel do ambiente onde a stack vai rodar (relevante para a tag do `mongo`).
6. Docker Hub: a data `tag_last_pushed` reflete o último push da tag, não necessariamente o primeiro; para as tags escolhidas, as datas de release oficiais (quando consultadas) batem ou são anteriores.
