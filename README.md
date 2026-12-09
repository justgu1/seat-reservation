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
| Grafana | http://localhost:3000 |
| Painel do RabbitMQ (só na máquina local) | http://127.0.0.1:15672 |

Para parar e apagar os dados: `docker compose down -v`.

### Configuração

Por variável de ambiente, validada na subida: um processo com configuração inválida não sobe.

| Variável | Padrão | Para quê |
|---|---|---|
| `PAYMENT_MIN_LATENCY_MS`, `PAYMENT_MAX_LATENCY_MS` | `200`, `1500` | latência do gateway de pagamento simulado |
| `PAYMENT_DECLINE_RATE` | `0.2` | taxa de recusa |
| `PAYMENT_TRANSIENT_ERROR_RATE` | `0` | taxa de falha temporária, que aciona o retry |
| `PAYMENT_RETRY_DELAYS_MS` | `1000,5000,15000` | espera antes de cada retry; uma fila `payment.retry.<n>` por valor (mudar os valores exige recriar essas filas; veja abaixo) |
| `HOLD_TTL_SECONDS` | `120` | prazo máximo de uma reserva PENDING, contado do `createdAt`; vencida, vira CANCELLED (`HOLD_EXPIRED`) |
| `EXPIRATION_INTERVAL_MS` | `5000` | intervalo da varredura de expiração, em cada worker |
| `IDEMPOTENCY_TTL_SECONDS` | `86400` | validade da Idempotency Key |
| `SEED_ENABLED` | `true` | cria um Event de demonstração |

Quem sobe a stack pode alterá-las: `PAYMENT_DECLINE_RATE=0.5 docker compose up -d ...`.

#### Mudar `PAYMENT_RETRY_DELAYS_MS`

O worker declara as filas na subida, e cada `payment.retry.<n>` guarda o seu delay como TTL. As filas ficam no volume do RabbitMQ e não são recriadas sozinhas: com um delay diferente do que já existe, o RabbitMQ recusa a declaração (`PRECONDITION_FAILED`) e o worker não fica ready. Só acrescentar degraus não exige nada.

Para aplicar novos delays, apague as filas de retry e suba a stack de novo:

```bash
docker compose stop worker
for n in 1 2 3; do docker compose exec rabbitmq rabbitmqctl delete_queue payment.retry.$n; done   # um por degrau antigo
PAYMENT_RETRY_DELAYS_MS=2000,10000,30000 docker compose up -d --scale worker=2
```

Mensagens que esperavam nessas filas se perdem: as reservas ficam PENDING até a Hold expiration cancelá-las. Em desenvolvimento, `docker compose down -v` também resolve, mas apaga todos os dados.

## Como testar

Requer Node 24 (`.node-version`) e Docker.

```bash
npm ci
npm run quality   # formato, tipos, lint, testes e build: o mesmo comando do CI
npm test          # só a suíte
```

Os testes sobem MongoDB e RabbitMQ reais com Testcontainers.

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

## Limitações conhecidas

- **Sem alta disponibilidade.** MongoDB, RabbitMQ e observabilidade têm uma instância: perder o container do banco é perder os dados até ele voltar.
- **Sem autenticação.** Por isso a Idempotency Key é global e dois clientes que escolham a mesma chave colidem. Use um UUID.
- **Sem rate limit**, de propósito: o k6 trata `429` como falha.
- **O relay e a expiração de reservas dependem de um worker no ar.**
- **O gateway pode ser chamado duas vezes** em entregas simultâneas; só um resultado é gravado. Um gateway real receberia o `reservationId` como chave de idempotência, e uma aprovação descartada pediria estorno.
- **A DLQ não é reprocessada sozinha**: serve para inspeção.
- **Os contadores de um Event são calculados a cada consulta**: corretos por construção, ao custo de uma agregação.
- **O Tempo roda em modo monolítico**, indicado para instalações pequenas, não para produção.
- **O limite de 2 vCPUs não é simulado no CI.**

## O que faria com mais tempo

- MongoDB com três nós, autenticação e a Idempotency Key escopada por cliente.
- Reprocessamento controlado da DLQ e idempotência no gateway.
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