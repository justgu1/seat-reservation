# Compose autossuficiente, com limite só de memória

O `compose.yaml` da raiz sobe tudo a partir de um clone limpo, com MongoDB, RabbitMQ e nginx próprios, porque a avaliação depende disso. Ele é também o ambiente de desenvolvimento: o projeto é uma exceção ao padrão de usar o `infra-local`. Só `8080` (nginx), `127.0.0.1:3000` (Grafana, com login: não há leitura anônima) e `127.0.0.1:15672` (painel do RabbitMQ) são publicados no host.

**Ordem de subida**: `mongo` saudável → `migrate` concluído → `api` e `worker`. O `worker` espera também o `rabbitmq` saudável; a `api` não depende dele. O `nginx` espera a `api` saudável, e um serviço `gateway-ready`, que termina na hora, espera o `nginx` saudável: assim o `docker compose up -d` só retorna com a API respondendo em `:8080`. O `depends_on` só ordena a subida: o `up -d` retorna logo depois de iniciar o `nginx`, que leva cerca de 100 ms para escutar. Medido em subidas do zero (volumes novos e `--build`), 6 de 8 primeiras chamadas em `:8080` foram recusadas. O `up --wait`, com um healthcheck no `nginx`, também resolveria, mas o comando da avaliação é fixo e não o tem; e o Compose reporta como erro, no `--wait`, o serviço que termina com sucesso sem que outro dependa dele (o `gateway-ready`). Ninguém depende da observabilidade. Os serviços de longa duração têm `restart: unless-stopped`, e o `worker` não tem healthcheck.

**Balanceador**: o nginx acompanha as réplicas com `server api:<porta> resolve` no upstream e não retenta um POST já enviado.

**Memória** (cerca de 5,6 GB dos 7):

| Serviço | Limite |
|---|---|
| `mongo` (cache WiredTiger de 0,5 GB) | 1 GB |
| `tempo`, `grafana` | 768 MB cada |
| `rabbitmq`, `prometheus`, `loki` | 512 MB cada |
| `api` (3 réplicas), `worker` (2 réplicas) | 256 MB cada |
| `otel-collector` | 256 MB |
| `nginx` | 64 MB |
| `migrate` (roda e termina) | 256 MB |
| `gateway-ready` (roda e termina) | 16 MB |

Medidos com os cenários e o `load.js`, com tudo preso a 2 CPUs: os picos ficaram abaixo da metade do limite, menos no `tempo` (391 MiB) e no `grafana` (445 MiB com os dashboards abertos). O `grafana` subiu de 512 MB para 768 MB por isso.

**CPU** (medido com os 2 vCPUs saturados a 150 req/s; vazão atendida antes e depois):

- **Healthchecks raros depois da subida** (30 s; 60 s no RabbitMQ), com `start_interval` curto para o `up -d` não demorar mais. Cada um sobe um processo (`mongosh`, uma VM Erlang, Node), e a cada 3 ou 5 s consumiam boa parte da máquina mesmo sem tráfego. Nada reinicia nem tira do balanceamento por estar unhealthy, então a frequência só atrasa o `docker compose ps`.
- **`--max-semi-space-size=32`** na API e no worker: o coletor de lixo era cerca de um quarto da CPU da API. Sozinho, levou a vazão de 64 para 109 req/s.
- **Grafana sem pré-instalar nem atualizar plugins**: ele baixava da internet logo ao subir.

Somados, com a stack aquecida e 120 req/s, o p95 caiu de 22 s para 0,1 s ([medição no README](../../README.md#medição-no-limite-de-recursos)).

Testados e não adotados: amostrar 10% dos traces (58% mais vazão sobre a base, mas perde o "um trace por Reservation" em 90% dos casos; fica em `OTEL_TRACES_SAMPLER_ARG`) e remover os spans de middleware do Express (sem diferença mensurável).

**Desligamento** no `SIGTERM`:

- `api`: `/health/ready` passa a `503`, para de aceitar conexões, termina as requisições em andamento e fecha MongoDB e telemetria. `stop_grace_period: 15s`.
- `worker`: cancela o consumidor, para o relay e a varredura, termina o que está em andamento e fecha as conexões. `stop_grace_period: 30s`.

## Considered Options

- **Usar o `infra-local` em desenvolvimento**: dois modos de subir para manter e explicar.
- **Limite de CPU por serviço**: com 2 vCPU, uma cota só estrangularia quem está ocupado.
- **Healthcheck no `worker`**: ele não tem HTTP, e o compose não reinicia um container só por estar unhealthy.

## Consequences

- Sem healthcheck ativo no nginx open source, o `503` não tira a réplica do balanceamento; quem tira é parar de aceitar conexões.
- Se o prazo de desligamento estourar, a mensagem sem ack é reentregue.
