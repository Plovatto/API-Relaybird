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

## Deploy (VM)

The files in [`deploy/`](deploy) run the published image on a single VM, reached through a Cloudflare Tunnel, so the VM opens no port and its own reverse proxy stays untouched. Production boot needs a real LLM provider, which arrives in Phase 3: the server refuses `LLM_PROVIDER=fake` in production, Gemini chat and embeddings are implemented (`GEMINI_CHAT_MODELS` is a comma-separated list tried in order), and Groq chat is implemented (`GROQ_MODELS`, same format). `LLM_PROVIDER` picks which provider's models are tried first; the other provider's follow when its key is set, and embeddings always use Gemini.

1. Copy `deploy/compose.yaml` to `/opt/relaybird/compose.yaml`.
2. Create `/etc/relaybird/api.env` from `.env.example` with `NODE_ENV=production`, `TRUST_PROXY_HOPS=1` and real values, then run `chmod 600 /etc/relaybird/api.env`.
3. In Cloudflare Zero Trust, create a tunnel, add the public hostname `relaybird-api.plovatto.dev` pointing to `http://api:3001`, and save its token as `TUNNEL_TOKEN=<token>` in `/etc/relaybird/tunnel.env` (`chmod 600`).
4. Start the stack with `docker compose -f /opt/relaybird/compose.yaml up -d`. The API listens on `127.0.0.1:3101` on the host, and the `tunnel` service starts once the API is healthy.
5. Copy `deploy/systemd/relaybird-update.service` and `deploy/systemd/relaybird-update.timer` to `/etc/systemd/system/` and run `systemctl daemon-reload && systemctl enable --now relaybird-update.timer`. Every 15 minutes it pulls the latest image, recreates the container if it changed and prunes images older than a week.

The pull request workflow `deploy.yml` validates the compose file with `docker compose config`.

## Re-embedding

After changing the embedding model, run `npm run reembed` from a checkout with the production `.env`: it queues every indexed document for re-embedding without reusing old vectors, swaps each document when it finishes and prints how many were queued.

## Demo data

`npm run db:seed` creates the demo organization `Fernwood Plant Studio` (slug from `DEMO_ORG_SLUG`, default `fernwood-plant-studio`) with six English Markdown documents from `seed/fernwood/`, then indexes them until they are ready. It reads the same environment as the server, runs the migrations first and is safe to run again: an existing demo organization keeps its documents. It also writes the demo organization's widget settings: the `WEB_ORIGIN` host is the allowed domain (test mode is on only for `localhost` and `127.0.0.1`), and the public key comes from the optional `DEMO_WIDGET_PUBLIC_KEY` (`pk_live_` plus 24 letters or digits), otherwise from the existing settings or a newly generated one, so running the seed again keeps the key. The public key is printed in the summary (it is not a secret) for the landing page to use. The owner account gets a random password that is never printed.

## Evaluation

`npm run eval` asks the questions in `eval/*.yaml` (answerable, out-of-scope and manipulation attempts, in Portuguese and English) to the answer engine and writes `eval/report.md` with accuracy, correct refusals, valid citations and latency. It needs a real LLM provider in `.env` and the seeded demo organization (`npm run db:seed`): it refuses `LLM_PROVIDER=fake` unless you pass `--allow-fake`, which only makes sense for a smoke run. On free tiers, pace the questions with `npm run eval -- --delay-ms=4000` (a non-negative number of milliseconds waited between cases, default 0) so the embedding limit per minute is not hit; the report states the delay used.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Pandora Becker Lovatto
