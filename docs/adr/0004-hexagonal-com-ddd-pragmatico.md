# Arquitetura hexagonal com DDD pragmático

As regras de reserva (tudo-ou-nada, ciclo de vida da reserva, idempotência, versão do evento) ficam em TypeScript puro, sem NestJS, MongoDB ou RabbitMQ, e falam com o mundo por portas que adaptadores implementam. Escolhemos isso para testar as regras sem infraestrutura e para trocar o banco ou a fila sem tocar no domínio. "Pragmático" significa o mínimo de cerimônia: interface só numa fronteira real (banco, fila, relógio, aleatoriedade, gateway de pagamento), tipos de domínio só para os termos do `GLOSSARY.md` e nenhum arquivo que não carregue uma responsabilidade própria. SOLID vale em todo o código.

## Considered Options

- **Camadas padrão do NestJS** (controller, service, repository com Mongoose): mais curto, mas mistura a regra com o framework e o banco, e só testa com o Mongo de pé.
