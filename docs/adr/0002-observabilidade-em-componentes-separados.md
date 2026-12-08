# Observabilidade em componentes separados

A stack de observabilidade sobe como componentes separados: OpenTelemetry Collector, Prometheus (métricas), Loki (logs), Tempo (traces) e Grafana. A aplicação só fala OTLP com o Collector. Escolhemos separar, e não a imagem tudo-em-um `grafana/otel-lgtm`, porque assim cada peça tem limite de memória e retenção próprios dentro do orçamento de 2 vCPU e 7 GB, dá para derrubar e explicar cada parte na operação ao vivo, e o desenho é o mesmo da plataforma de produção que já usamos (`infra-k8s`).

## Consequences

São mais arquivos de configuração (Collector, datasources, provisionamento do Grafana). O preço é aceito em troca de controle e de paridade com produção.
