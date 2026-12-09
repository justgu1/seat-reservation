# Spec: Plataforma, código, testes e CI

## Problema

A avaliação sobe a solução de um clone limpo, com três APIs e dois workers, numa máquina de 2 vCPUs e 7 GB, roda os cenários do k6, lê o código e opera a stack ao vivo. Qualquer passo manual ou peça que não se explica reprova.

## Solução

Um monorepo com uma imagem só, um `compose.yaml` autossuficiente que sobe tudo na ordem certa, um comando `quality` igual ao do CI, uma suíte que só exige Docker e um README que explica como rodar e por quê.

## Histórias de usuário

1. Como avaliador, quero subir tudo com `docker compose up -d --build --scale api=3 --scale worker=2`, sem passo manual.
2. Como avaliador, quero que o comando só retorne com a API pronta, para rodar o k6 em seguida.
3. Como avaliador, quero a API em `localhost:8080`, distribuída entre as réplicas, e o Grafana em `localhost:3000`.
4. Como avaliador, quero que a stack caiba em 2 vCPUs e 7 GB sem credenciais externas.
5. Como avaliador, quero `/health/live` e `/health/ready` que reflitam o estado real.
6. Como operador, quero escalar, derrubar e religar serviços sem perder a venda.
7. Como operador, quero que o balanceador acompanhe réplicas criadas e removidas.
8. Como operador, quero que um POST já enviado não seja retentado pelo balanceador, para não duplicar pedidos.
9. Como operador, quero que a API termine as requisições em andamento ao receber `SIGTERM`.
10. Como operador, quero ver o painel do RabbitMQ localmente, sem expô-lo na rede.
11. Como operador, quero que a falta da observabilidade não impeça a aplicação de funcionar.
12. Como operador, quero que a stack não fique pronta se uma migration falhar.
13. Como operador, quero que um processo com configuração inválida não suba.
14. Como desenvolvedor, quero o mesmo compose em desenvolvimento, para não manter dois modos de subir.
15. Como desenvolvedor, quero um comando `quality` que rode formato, lint, tipos, testes e build.
16. Como desenvolvedor, quero `npm test` rodando a suíte inteira só com Docker instalado.
17. Como desenvolvedor, quero que o lint impeça o domínio de depender de framework, banco, fila ou telemetria.
18. Como desenvolvedor, quero que o lint impeça acesso ao MongoDB fora do wrapper que injeta a sessão.
19. Como desenvolvedor, quero que o CI rode a cada push o `quality`, o build da imagem e os cenários do k6 contra a stack completa.
20. Como desenvolvedor, quero os logs dos serviços guardados quando o e2e falhar.
21. Como avaliador, quero um README com como rodar e testar, decisões, alternativas, trade-offs, limitações, o que faria com mais tempo e como a IA foi usada.

## Decisões de implementação

**Stack** ([pesquisa de versões](https://github.com/justgu1/seat-reservation/blob/research/stack-e-versoes/docs/research/stack-e-versoes.md), `seat-reservation#3`)

- Node 24 LTS, NestJS 11 (a instrumentação OTel não suporta o 12), TypeScript 5.9.
- Driver nativo `mongodb` com `withTransaction`; `amqplib` direto; Zod; pino com nestjs-pino; Jest e Testcontainers.
- Versões das bibliotecas e das imagens conforme a pesquisa, com lockfile congelado. O MongoDB é a exceção: `mongo:8.0.38`, fixado pelo digest (`seat-reservation#10`).

**Código** ([ADR 0004](../adr/0004-hexagonal-com-ddd-pragmatico.md), [ADR 0009](../adr/0009-monorepo-com-npm-workspaces.md), [ADR 0010](../adr/0010-sessao-da-transacao-implicita.md))

- npm workspaces com project references, compilado com `tsc`: apps `api` e `worker`, pacotes `core` e `infra`. Um lockfile, um Dockerfile, uma imagem.
- Casos de uso ligados aos adaptadores por `useFactory`; interface só em fronteira real.
- Nenhum estado no processo.
- Limites do `quality`: complexidade 10, aninhamento 4, 300 linhas por arquivo, 50 por função, 4 parâmetros, até 2% de duplicação (fora os testes). Tipos estritos.

**Compose** ([ADR 0003](../adr/0003-mongodb-em-replica-set-de-um-no.md), [ADR 0011](../adr/0011-migrations-e-seed-em-servico-proprio.md), [ADR 0014](../adr/0014-compose-autossuficiente-com-limites-de-memoria.md))

- Serviços: `mongo` (replica set de um nó, iniciado por healthcheck idempotente), `rabbitmq`, `migrate`, `api`, `worker`, `nginx` e a [observabilidade](observabilidade.md).
- Ordem: `mongo` saudável → `migrate` concluído → `api` e `worker`; o `worker` espera o `rabbitmq`, a `api` não; o `nginx` espera a `api` saudável, e o `gateway-ready` espera o `nginx`; ninguém depende da observabilidade.
- Publicados no host só `8080`, `3000` e `127.0.0.1:15672`.
- Limites só de memória, conforme a tabela do ADR 0014 (cerca de 5,3 GB).
- `restart: unless-stopped` nos serviços de longa duração; o `worker` não tem healthcheck.
- As variáveis de pagamento e de hold são repassadas do ambiente de quem sobe.
- `migrate-mongo` cria coleções e índices.

**Saúde e desligamento**

- `ready` da API testa só o MongoDB; escrito à mão.
- `SIGTERM` na API: `ready` passa a `503`, para de aceitar conexões, termina o que está em andamento e fecha MongoDB e telemetria; `stop_grace_period: 15s`.

**CI** (GitHub Actions, todo push): job `quality` (`npm ci` e o comando, que inclui `npm test`); job `image`; job `e2e` com `--scale api=3 --scale worker=2`, rodando `double-booking`, `lost-update`, `idempotency` e `chaos.sh`.

## Decisões de teste

Um bom teste observa comportamento por fora e continua valendo se o interior for reescrito.

- **Costura principal**: a API por HTTP e o worker pela fila, com MongoDB e RabbitMQ reais via Testcontainers.
- **Unitários do domínio**, sem Docker.
- **Integração de adaptador** só onde a costura principal não alcança.
- **Concorrência**: três instâncias da API no mesmo processo contra o mesmo MongoDB.
- Os cenários por funcionalidade estão nas specs de [eventos](eventos.md), [reservas](reservas.md) e [pagamento](pagamento.md).
- Desta spec: liveness e readiness (inclusive MongoDB fora), desligamento com requisição em andamento, configuração inválida e a subida de clone limpo no `e2e`.

## Fora do escopo

Produção (k8s, homolog, deploy), MongoDB com três nós, `infra-local`, autenticação, rate limit, frontend, sharding. Entram no README como "com mais tempo".

## Notas

- Antes da entrega: rodar tudo à mão, com o `load.js`, num Codespace de 2 cores. O CI não simula o limite de 2 vCPUs, e os limites de memória são ajustados nessa medição.
- A confirmar na implementação: compatibilidade do `migrate-mongo` com o MongoDB e o driver escolhidos.
- Prazo: entrega até 2026-12-15, com o CI verde no commit entregue.
