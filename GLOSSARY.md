# Reserva de Assentos

Venda de assentos de um evento sob disputa: muitas pessoas tentando os mesmos lugares ao mesmo tempo, com pagamento confirmado depois.

## Evento e assentos

**Event**:
Um show com data e um conjunto fixo de assentos, criado de uma vez. Tem uma versão que só muda quando o próprio evento é editado.
_Avoid_: show, sessão

**Version**:
Número da edição atual de um Event, que começa em 1. Reservas nunca a alteram.
_Avoid_: revisão

**Seat**:
Um lugar de um Event, identificado por fileira (letra) e número, como `B7`. Está sempre em um de três estados: AVAILABLE, HELD ou SOLD.
_Avoid_: ingresso, lugar, cadeira

**AVAILABLE**:
Estado do Seat livre para reserva, sem Reservation associada.
_Avoid_: livre

**HELD**:
Estado do Seat segurado por uma Reservation PENDING, à espera do pagamento.
_Avoid_: bloqueado, travado, locked

**SOLD**:
Estado do Seat de uma Reservation CONFIRMED. É definitivo.
_Avoid_: ingresso, vendido-pendente

**Hold**:
O ato de passar os Seats pedidos de AVAILABLE para HELD, todos ou nenhum.
_Avoid_: lock, bloqueio

## Reserva e pagamento

**Reservation**:
Pedido de 1 a 6 Seats de um Event, feito de uma vez. Nasce PENDING e termina CONFIRMED ou CANCELLED.
_Avoid_: pedido, compra, booking

**PENDING**:
Estado da Reservation cujos Seats estão HELD e cujo pagamento ainda não terminou.
_Avoid_: aguardando, em aberto

**CONFIRMED**:
Estado final da Reservation com pagamento aprovado; seus Seats ficam SOLD.
_Avoid_: paga, aprovada

**CANCELLED**:
Estado final da Reservation com pagamento recusado, pagamento sem resposta depois de todas as tentativas ou hold expirado; seus Seats voltam a AVAILABLE.
_Avoid_: recusada, expirada, falha

**Cancellation reason**:
Por que uma Reservation está CANCELLED: PAYMENT_DECLINED (Payment decline), RETRIES_EXHAUSTED (nenhuma resposta final depois de todas as tentativas) ou HOLD_EXPIRED (Hold expiration).
_Avoid_: motivo da falha, código de erro

**Idempotency Key**:
Identificador escolhido pelo cliente para uma intenção de compra. Enquanto a chave for válida, repeti-la com o mesmo pedido devolve a mesma Reservation.
_Avoid_: request id, chave de deduplicação

**Hold expiration**:
Cancelamento de uma Reservation que continua PENDING depois do tempo máximo de hold.
_Avoid_: timeout da reserva

**Payment decline**:
Resposta final do gateway recusando o pagamento. Leva a Reservation a CANCELLED e nunca é repetida.
_Avoid_: erro de pagamento

**Transient payment failure**:
Falha temporária do gateway, sem resposta final, que vale tentar de novo.
_Avoid_: recusa
