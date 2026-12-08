# Relaybird API

[English](README.md) | Português

API REST e Socket.IO do Relaybird, um SaaS multi-tenant de atendimento com IA: respostas a partir dos seus documentos, com fontes, e passagem ao vivo para um atendente humano.

> **Status:** em construção (Fase 0: fundação).

- Stack: Express 5, TypeScript, Drizzle ORM, PostgreSQL com pgvector, Socket.IO.
- Repositório complementar: [Relaybird](https://github.com/Plovatto/Relaybird), app web (painel, site público e widget).
- Os requisitos têm IDs estáveis (`RF-`, `RN-`, `SEG-`, `RNF-`, `PRIV-`), citados em issues, commits, testes e pull requests.

## Docker

Construa e rode a imagem com um arquivo de env (veja `.env.example`). A imagem define `NODE_ENV=production`, que recusa o provedor de LLM fake, e os provedores reais chegam na Fase 3; até lá, adicione `-e NODE_ENV=development` para rodar localmente:

```sh
docker build -t relaybird-api .
docker run --rm -p 3001:3001 -e NODE_ENV=development --env-file .env relaybird-api
```

Cada push na `main` publica a imagem em `ghcr.io/plovatto/relaybird-api` com as tags `latest` e `sha-<sha curto>`.

## Como contribuir

Veja o [CONTRIBUTING.md](CONTRIBUTING.md) (em inglês). Vulnerabilidades devem ser reportadas como descrito no [SECURITY.md](SECURITY.md).

## Licença

[MIT](LICENSE) © 2026 Pandora Becker Lovatto
