#!/usr/bin/env bash
# Demonstra a DLQ do pagamento (payment.dlq), com a stack de pé.
#
#   ./scripts/dlq.sh             o caminho real: o gateway falha sempre, a Reservation esgota os
#                                retries, é cancelada e a mensagem vai para a DLQ (cerca de 1 min)
#   ./scripts/dlq.sh malformed   publica uma mensagem inválida, que vai direto para a DLQ
#   ./scripts/dlq.sh clear       esvazia a DLQ, e o alerta se resolve
#
# O modo padrão recria os workers com PAYMENT_TRANSIENT_ERROR_RATE=1 e, ao sair, os recria com a
# configuração normal. Enquanto isso, qualquer outro pagamento também falha.
# Variáveis opcionais: BASE_URL, RABBIT_URL.
set -euo pipefail
cd "$(dirname "$0")/.."

BASE_URL="${BASE_URL:-http://localhost:8080}"
RABBIT_URL="${RABBIT_URL:-http://127.0.0.1:15672}"

# As credenciais de desenvolvimento do compose.yaml.
rabbit() {
  curl -sS --fail -u seat:seat -H 'content-type: application/json' "$@"
}

post() {
  curl -sS --fail "$BASE_URL$1" -H 'content-type: application/json' "${@:2}"
}

id_of() {
  sed -E 's/.*"id":"([^"]+)".*/\1/'
}

# Lê sem consumir: as mensagens voltam para a fila.
show_dlq() {
  echo "dlq: conteúdo da payment.dlq (o motivo está no header x-dlq-reason):"
  rabbit "$RABBIT_URL/api/queues/%2F/payment.dlq/get" \
    -d '{"count":10,"ackmode":"ack_requeue_true","encoding":"auto"}'
  echo
}

malformed() {
  rabbit "$RABBIT_URL/api/exchanges/%2F/amq.default/publish" \
    -d '{"properties":{},"routing_key":"payment","payload":"nao-e-json","payload_encoding":"string"}'
  echo
  sleep 3
  show_dlq
}

retries() {
  local workers event reservation id body
  workers="$(docker compose ps -q worker | wc -l | tr -d ' ')"
  if [ "$workers" -eq 0 ]; then
    echo "dlq: nenhum worker em execução (suba a stack antes)" >&2
    exit 1
  fi
  # shellcheck disable=SC2064 # o número de workers é o de agora
  trap "echo 'dlq: restaurando os workers'; docker compose up -d --no-deps --scale worker=$workers worker" EXIT

  echo "dlq: recriando $workers worker(s) com o gateway falhando sempre"
  PAYMENT_TRANSIENT_ERROR_RATE=1 docker compose up -d --no-deps --scale "worker=$workers" worker

  event="$(post /events -d '{"name":"DLQ","startsAt":"2027-03-10T20:00:00Z","rows":1,"seatsPerRow":2}' | id_of)"
  reservation="$(post "/events/$event/reservations" \
    -H "Idempotency-Key: dlq-$(date +%s)-$RANDOM" -d '{"seatIds":["A1"]}')"
  id="$(echo "$reservation" | id_of)"
  echo "dlq: reservationId $id criada; esperando os retries (1 s, 5 s e 15 s)"

  for _ in $(seq 1 45); do
    sleep 2
    body="$(curl -sS --fail "$BASE_URL/reservations/$id")"
    case "$body" in *'"PENDING"'*) ;; *) break ;; esac
  done
  echo "$body"
  sleep 2
  show_dlq
}

case "${1:-retries}" in
  retries) retries ;;
  malformed) malformed ;;
  clear)
    rabbit -X DELETE "$RABBIT_URL/api/queues/%2F/payment.dlq/contents"
    echo "dlq: payment.dlq esvaziada"
    ;;
  *)
    echo "uso: $0 [retries|malformed|clear]" >&2
    exit 2
    ;;
esac
