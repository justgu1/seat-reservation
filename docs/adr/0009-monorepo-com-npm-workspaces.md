# Monorepo com npm workspaces

O repositório é um monorepo de **npm workspaces**, com TypeScript project references, compilado com `tsc`. Há um lockfile, um Dockerfile e uma imagem; no compose, `api` e `worker` mudam apenas o `command`.

```
apps/api/         HTTP: controllers, schemas Zod, exception filter, ApiModule
apps/worker/      consumidor, relay, varredura, gateway simulado, WorkerModule
packages/core/    events/ reservations/ payment/ outbox/  (domain, application, portas)
packages/infra/   MongoDB (repositórios, UnitOfWork), RabbitMQ, config, telemetria
```

`apps` usam `infra` e `core`; `infra` usa `core`; `core` não usa nenhum dos outros nem declara NestJS, `mongodb`, `amqplib` ou OpenTelemetry. Uma regra de lint no `quality` confirma essa fronteira. As pastas de `core` são módulos de um único contexto delimitado, o do `GLOSSARY.md`.

O `core` é TypeScript puro: os casos de uso são classes ligadas aos adaptadores por `useFactory` nos módulos de `apps`.

## Considered Options

- **Um pacote só, com dois entrypoints**: menos arquivos de configuração, mas a fronteira do núcleo dependeria apenas do lint.
- **Modo monorepo do Nest CLI**: o compilador padrão é um bundler, que pode atrapalhar a instrumentação do OpenTelemetry. Com `tsc`, os aliases de caminho entre bibliotecas precisariam de mais uma ferramenta.
- **Nx ou Turborepo**: cache e orquestração que quatro pacotes não precisam.
- **`apps` e um único `packages/shared`**: mais fácil de ler, sem a garantia de que as regras não dependem do banco.
- **Um pacote por assunto**: muitos `package.json` para pouco código.
