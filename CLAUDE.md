# Seat Reservation

Desafio técnico: API de reserva de assentos (NestJS, MongoDB, RabbitMQ, Grafana). O enunciado original está em `TARGET.md`; o contrato em `openapi.yaml`; os cenários de avaliação em `k6/` e `scripts/chaos.sh`.

## Agent skills

### Issue tracker

Issues no GitHub (`justgu1/seat-reservation`), no Project "Seat Reservation" (#10). See `docs/agents/issue-tracker.md`.

### Domain docs

Contexto único: `GLOSSARY.md` na raiz e ADRs em `docs/adr/`. Specs em `docs/specs/`.

## Estrutura

- `packages/core/src/<módulo>/{domain,application,ports}`: modelos e regras, casos de uso (com os modelos de leitura) e portas. O que é de vários módulos fica em `shared/`.
- `packages/infra/src`: `config/`, `mongo/` (cliente, UnitOfWork, `ScopedCollection`; repositórios em `mongo/<módulo>/`), `rabbitmq/`, `payments/`, `logging/` (o pino dos dois apps), `telemetry/` e `seed/`. O SDK (`telemetry/start.ts`) sai pelo subcaminho `@seat/infra/telemetry`, não pelo índice (o que usa só a API do OpenTelemetry sai pelo índice): ele tem de iniciar antes de qualquer `import` que carregue `http`, `express` ou `pino`, e o `main.ts` o importa primeiro.
- `apps/api/src`: uma pasta por módulo (`events/`: controller e schemas Zod), `health/`, `http/` (filtro de erros, validação) e `logging/` (o logger da API e a linha por requisição). Os testes espelham as pastas.

## Convenções

- Docs em pt-BR; código e termos do domínio em inglês, iguais ao contrato e ao `GLOSSARY.md`.
- Hexagonal com DDD pragmático e SOLID (ADR 0004): interface só em fronteira real, nenhum arquivo sem responsabilidade própria.
- Várias réplicas da API e do worker: nada de estado no processo.
- Não usa o `infra-local`: o `compose.yaml` do repo é autossuficiente, também em desenvolvimento (ADR 0014).
- Um comando `quality` (formato, lint, tipos, testes, build), o mesmo que o CI roda. `npm test` roda a suíte inteira.
- Limites: complexidade 10, aninhamento 4, 300 linhas por arquivo, 50 por função, 4 parâmetros, até 2% de duplicação (código, não testes).
- Testes observam o comportamento por fora; tipos estritos; lockfile congelado no CI.
- Logs JSON com `trace_id` e `span_id`; nenhum dado pessoal na telemetria; o app funciona sem o coletor.
- Sem rate limit nas rotas: o k6 trata `429` como falha.
- Commits sem coautoria do Claude.

## Desenvolvimento

- O repo fica no WSL (`~/orca/seat-reservation`), onde está o Docker.
- Node 24 (`.node-version`), sem trocar o do sistema: `~/.local/bin/fnm exec --using=24.22.2 -- npm run quality`.
- `npm test` compila antes (`pretest`): o teste de boot executa o `dist/` como o container.
- Stack: `docker compose up -d --build --scale api=3`; remover com `docker compose down -v` (só os volumes deste projeto).
