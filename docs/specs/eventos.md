# Spec: Events e Seats

Termos conforme o [GLOSSARY.md](../../GLOSSARY.md). O contrato é o [openapi.yaml](../../openapi.yaml); esta spec não o repete, só acrescenta o que ele deixa em aberto.

## Problema

Quem vende ingressos precisa publicar um Event com um conjunto fixo de Seats, consultar a ocupação enquanto a venda acontece e corrigir nome ou data sem que uma edição apague outra em silêncio.

## Solução

A API cria o Event com todos os seus Seats de uma vez, devolve os contadores e o mapa de assentos sempre coerentes entre si e só aceita uma edição feita a partir da Version atual.

## Histórias de usuário

1. Como organizador, quero criar um Event com nome, data, fileiras e assentos por fileira, para abrir a venda.
2. Como organizador, quero que os Seats sejam gerados com fileira em letra e número a partir de 1, para identificar cada um como o público conhece (`B7`).
3. Como organizador, quero que o Event e os Seats nasçam juntos ou não nasçam, para nunca existir um Event com mapa incompleto.
4. Como organizador, quero receber `400 VALIDATION_ERROR` para dados fora dos limites ou campos desconhecidos, para saber que nada foi criado.
5. Como organizador, quero receber o `ETag` já na criação, para editar sem uma consulta a mais.
6. Como comprador, quero consultar um Event e ver quantos Seats estão AVAILABLE, HELD e SOLD, para saber se vale a pena tentar.
7. Como comprador, quero que os contadores batam com o mapa de assentos, para não ver informação contraditória.
8. Como comprador, quero o mapa na ordem natural (`A1`, `A2`, … `A10`, `B1`), para montar a tela sem reordenar.
9. Como comprador, quero ver em cada Seat o estado e a Reservation dona dele, para distinguir o que está segurado do que está vendido.
10. Como organizador, quero editar o nome, a data ou os dois, para corrigir o anúncio.
11. Como organizador, quero que uma edição aceita aumente a Version em 1 e devolva o novo `ETag`, para encadear edições.
12. Como organizador, quero receber `412 VERSION_MISMATCH` quando edito a partir de uma Version antiga, para não sobrescrever o trabalho de outra pessoa.
13. Como organizador, quero que, entre várias edições simultâneas com o mesmo `If-Match`, exatamente uma vença, mesmo em réplicas diferentes.
14. Como organizador, quero receber `428 PRECONDITION_REQUIRED` sem `If-Match`, para não editar às cegas por engano.
15. Como organizador, quero que reservas nunca mudem a Version, para a venda não invalidar a minha edição.
16. Como cliente da API, quero `404 NOT_FOUND` para um Event que não existe, seja qual for o formato do id.
17. Como cliente da API, quero todos os erros no formato `{code, message}`, para tratar tudo do mesmo jeito.
18. Como avaliador, quero um Event de demonstração já criado ao subir a stack, para explorar a API sem preparação.
19. Como desenvolvedor, quero desligar o Event de demonstração por variável de ambiente, para partir de um banco vazio.

## Decisões de implementação

**Dados** ([ADR 0005](../adr/0005-seats-em-colecao-propria.md))

- Event guarda `name`, `startsAt`, `rows`, `seatsPerRow` e `version`.
- Cada Seat é um documento próprio, com `eventId`, `seatId`, `row`, `number`, `status` e `reservationId`.
- Índices de Seat: único por `eventId` e `seatId`; por `eventId` e `status` (contadores); por `eventId`, `row` e `number` (ordem do mapa).
- Identificadores são UUIDv7, gravados como UUID do BSON e expostos como string.
- Event e Seats (até 2.600) são gravados na mesma transação.

**Comportamento**

- Os contadores são contados a partir dos Seats a cada consulta, sem número gravado no Event e sem cache.
- A edição é uma escrita condicional à Version informada; não há lock.
- O `ETag` é a Version entre aspas. `If-Match` fora do formato `"n"` é `400`.
- Ordem das checagens do `PATCH`: `428` → `400` → `404` → `412`.
- Corpo do `PATCH` exige ao menos um campo e recusa campos desconhecidos.

**Erros e validação** (valem para toda a API)

- A validação de formato é estrita, sem coerção, no adaptador HTTP.
- Erros de domínio carregam só um `code`; um único filtro os traduz para status HTTP e `{code, message}`, inclusive JSON malformado e rota inexistente.
- Erro inesperado vira `500 INTERNAL_ERROR`, com log e sem detalhes na resposta.
- Sem rate limit: o k6 trata `429` como falha.

**Seed** ([ADR 0011](../adr/0011-migrations-e-seed-em-servico-proprio.md)): um Event de 10 fileiras × 20 assentos, idempotente, ligado por padrão (`SEED_ENABLED`).

## Decisões de teste

Um bom teste observa o que um cliente observa: status, headers e corpo. Não confere chamadas internas nem a forma dos documentos.

- **Comportamento por HTTP** (principal): criação e seus limites, contadores e ordem do mapa, todas as respostas do `PATCH` e a ordem das checagens, ids inexistentes e malformados.
- **Concorrência**: três instâncias da API contra o mesmo MongoDB, com vários `PATCH` simultâneos no mesmo `If-Match`; exatamente um `200`.
- **Unitários do domínio**: geração dos identificadores de Seat e regras da Version.
- **e2e**: `k6/lost-update.js`.

## Fora do escopo

Apagar Event, alterar o número de assentos, listar Events, paginação do mapa, autenticação e autorização.

## Notas

Não há testes anteriores no repositório; os desta spec e da [de reservas](reservas.md) passam a ser a referência.
