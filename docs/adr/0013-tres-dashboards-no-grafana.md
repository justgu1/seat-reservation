# Três dashboards no Grafana, com a visão geral em duas densidades

O Grafana é provisionado com três dashboards, cada um para uma pergunta:

1. **Visão geral**, para operar ao vivo numa tela só, sem scroll, em quatro faixas:
   - totais do período com a taxa atual, 5xx, latência, tempo até CONFIRMED e os alertas;
   - a jornada em colunas: API → Outbox → Fila → Worker → Resultado, para a falha ser lida da esquerda para a direita;
   - por rota: tabela RED, taxa e latência;
   - logs e traces.
2. **Requisições**: filtros por rota, status, `trace_id`, `reservationId`, `eventId` e código; agregados por rota e status, por código, por Event e por réplica; distribuição de latência e uma linha por requisição.
3. **Transações**: agregados por resultado, por Event e por número de tentativas; tempo por passo; lista de Reservations e o trace da escolhida.

**Percentis**: latência e tempo até CONFIRMED aparecem em p50, p95 e p99. No gráfico por rota, uma variável escolhe o percentil, porque seis rotas vezes três percentis seriam ilegíveis. O alerta continua no p95.

**Telas menores**: a visão geral tem uma segunda versão, compacta, com os mesmos dados e os gráficos reduzidos a valor com minigráfico. É outro arquivo de dashboard, porque o Grafana não troca o conteúdo de um painel conforme o tamanho da tela. A completa mira 1920×1080 em modo kiosk.

**Sinais que isso exige**, além do catálogo já decidido para métricas, logs e traces:

- O log de cada requisição leva método, rota, status, código de erro, duração e réplica.
- O log de cada mudança de estado da Reservation leva Cancellation reason, número de tentativas e tempo desde o `createdAt`.
- A espera no outbox e a espera na fila são spans criados pela aplicação.

Os identificadores continuam fora dos labels de métrica: agregados por Event ou Reservation vêm dos logs e dos traces.

**Ordem de implementação**: visão geral completa, Requisições, Transações e, por último, a compacta.

## Considered Options

- **Linhas por tema** (saúde, HTTP, negócio, fila, logs): fácil de conferir contra o enunciado, mas exige scroll e separa causa e efeito.
- **Só a jornada, com scroll**: boa para explicar o fluxo, mas deixa as rotas fora da primeira tela.
- **Um dashboard único com tudo**: o detalhe por requisição e por transação não cabe sem scroll.

## Consequences

- São quatro arquivos JSON para manter, e a visão completa e a compacta repetem consultas.
- O protótipo tem bordas e caixas em volta de cada etapa que o tema do Grafana não permite reproduzir; vale a organização e os dados, não o desenho.
- Validado na implementação: a visão geral completa cabe sem scroll em 1920×1080, com `autofitpanels`.
- Validado na implementação: o Tempo 3.1.1, com a configuração padrão, responde o tempo por passo por TraceQL metrics em janelas de até 24 h (a retenção da stack), então não foi preciso alternativa. Os filtros do dashboard não valem para esse painel: os spans do caminho não têm `eventId`.
- A compacta rola em telas com menos de ~1000 px de altura. O Grafana esconde o minigráfico em painéis baixos, e entre perder o minigráfico e rolar a tela, ficou rolar.

O protótipo, com dados simulados, está na branch `prototype/dashboard-grafana`, que não é mesclada.
