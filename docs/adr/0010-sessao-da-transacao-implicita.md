# Sessão da transação implícita, por AsyncLocalStorage

As portas não recebem sessão nem `tx`. `UnitOfWork.run` guarda a sessão do MongoDB num `AsyncLocalStorage`, e os repositórios a obtêm dali. O driver não faz isso sozinho: uma operação sem `{ session }` fica fora da transação sem erro nenhum. Por isso há três proteções:

1. Os repositórios acessam as coleções por um wrapper que injeta a sessão ativa em toda operação.
2. O lint proíbe `db.collection()` e o import de `Collection` fora desse wrapper.
3. As escritas que exigem transação lançam erro em execução se não houver uma ativa.

## Considered Options

- **`tx` opaco passado a cada chamada**: o compilador acusa o esquecimento, mas toda assinatura das portas carrega um detalhe de persistência.

## Consequences

O lint não enxerga se um caso de uso chamou uma escrita fora do `UnitOfWork`; só a verificação em execução e os testes de integração pegam. Operações em paralelo (`Promise.all`) continuam proibidas dentro da transação.
