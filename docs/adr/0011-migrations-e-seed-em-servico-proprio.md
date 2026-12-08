# Migrations e seed num serviço próprio do compose

Coleções e índices são criados por migrations do `migrate-mongo`. Quem as aplica é o serviço `migrate` do compose, que roda uma vez e termina; `api` e `worker` só sobem depois que ele termina com sucesso. O comando único de subida continua sem passo manual.

No mesmo serviço, depois das migrations, um seed idempotente cria um Event de demonstração (10 fileiras × 20 assentos), sem Reservations. Vem ligado e é desligado com `SEED_ENABLED=false`. Os cenários do k6 criam os próprios Events e não dependem dele.

## Considered Options

- **Criar os índices na subida da API e do worker**: sem ferramenta nem serviço extra, mas sem histórico das mudanças e com todas as réplicas fazendo o mesmo trabalho.
- **Executor de migrations próprio**: uma dependência a menos, ao custo de código que não é do problema.

## Consequences

Falha na migration impede a stack de ficar pronta. A compatibilidade do `migrate-mongo` com as versões escolhidas do MongoDB e do driver ainda precisa ser confirmada na implementação.
