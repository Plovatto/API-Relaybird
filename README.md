# Relaybird API

English | [Português](README.pt-BR.md)

REST and Socket.IO API for Relaybird, a multi-tenant AI customer-support SaaS: answers from your docs with citations, then live human handoff.

> **Status:** under construction (Phase 0: Foundation).

- Stack: Express 5, TypeScript, Drizzle ORM, PostgreSQL with pgvector, Socket.IO.
- Companion repository: [Relaybird](https://github.com/Plovatto/Relaybird), the web app (dashboard, public site and widget).
- Requirements are tracked by stable IDs (`RF-`, `RN-`, `SEG-`, `RNF-`, `PRIV-`) cited in issues, commits, tests and pull requests.

## Docker

Build and run the image with an env file (see `.env.example`). The image sets `NODE_ENV=production`, which refuses the fake LLM provider, and the real providers arrive in Phase 3, so until then add `-e NODE_ENV=development` to run it locally:

```sh
docker build -t relaybird-api .
docker run --rm -p 3001:3001 -e NODE_ENV=development --env-file .env relaybird-api
```

Every push to `main` publishes the image to `ghcr.io/plovatto/relaybird-api` with the tags `latest` and `sha-<short sha>`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Pandora Becker Lovatto
