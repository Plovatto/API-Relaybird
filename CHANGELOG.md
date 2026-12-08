# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Repository setup: license, bilingual README, contribution guide, security policy, code of conduct, issue and pull request templates, Dependabot configuration.
- TypeScript ESM project scaffold: strict TypeScript 6, ESLint, Prettier, Vitest with coverage thresholds for domain modules, and separate Postgres test config (#1).
- GitHub Actions: CI (format, lint, typecheck, unit and Postgres tests against `pgvector/pgvector`, build, `npm audit`), CodeQL, PR title check and weekly OpenSSF Scorecard, all actions pinned by commit SHA with least-privilege permissions (#2).
- App foundation: `createApp(deps)` separate from `server.ts`, environment validated with Zod at startup (test Stripe keys only, fake LLM provider refused in production), `AppError` with pt and en messages resolved from `Accept-Language` (default en), JSON error handler with `INTERNAL_ERROR` and request id, and Pino logs with a per-request `requestId` and redaction of cookies, authorization, passwords and tokens (#3).
- Security middleware: Helmet headers (HSTS for one year, nosniff, strict referrer policy), CORS limited to the web origin with credentials, `Origin` check on state-changing requests (`ORIGIN_NOT_ALLOWED`), 100 KB JSON body limit (`PAYLOAD_TOO_LARGE`) and a global per-IP rate limit of 300 requests per minute (`RATE_LIMITED` with `Retry-After`) (#4).
- LLM provider interface (`embed`, `complete`, `stream`) with a deterministic fake provider (768-d hash-based embeddings, scripted answers and chunked streaming) and a factory that refuses fake in production and fails fast for gemini and groq until Phase 3 (#8).
- Database foundation: Drizzle ORM on `pg`, migrations applied at startup (fails fast on error), first migration enabling `pgvector`, PGlite test harness per test and a real Postgres harness with a temporary schema per test for `test:pg` (#5).
- Health check and API docs: `GET /health` reports the database with a 3 s timeout (200 or 503) and skips the global rate limit, the OpenAPI 3.1 document is generated from Zod schemas at `/docs/openapi.json`, Swagger UI is public at `/docs`, and `/docs/socket-events.json` serves an empty events catalog (#6).
- Job queue in Postgres: `jobs` table, `enqueue`, a single worker in the API process using `FOR UPDATE SKIP LOCKED` with retries and exponential backoff, lease-based crash recovery, `RetryLaterError` to reschedule without spending an attempt, idle polling backoff so the database can autosuspend, and graceful shutdown on SIGTERM and SIGINT (#7).
- Docker image: multi-stage `Dockerfile` on a digest-pinned `node:22-slim` running as a non-root user with production dependencies only, and a Docker workflow that builds the image, smoke tests `/health` and `/docs/openapi.json` against `pgvector`, and publishes `ghcr.io/plovatto/relaybird-api` from `main` (#9).
- VM deploy files: `deploy/compose.yaml` (project `relaybird`, loopback port 3101, memory and CPU limits, log rotation, `/health` healthcheck), Caddy site snippet, systemd timer that updates the API image, a CI check that validates the compose file and a README deploy section (#10).
- Identity schema and security helpers: `users`, `recovery_codes`, `sessions`, `organizations` and `memberships` tables (one owner per organization enforced by a partial unique index), scrypt password hasher (N=2^16, r=8, p=1, at most 2 concurrent hashes) with a dummy verification, session token hashing, recovery codes stored as HMAC keyed from `ENCRYPTION_KEY`, SecLists 10k common-password check, and injectable hasher and clock in `AppDeps` (#25).
- Sign-up and sessions: `POST /api/auth/signup` creates the user, an owned organization with a unique slug, 8 recovery codes shown once and a session in one transaction, `rb_session` cookie (HttpOnly, SameSite=Strict, 30 days, 7 idle days, at most 20 active sessions, approximate IP), `requireSession` middleware with a 300 requests per minute per-user limit and `GET /api/me` with the profile and memberships, all registered in the OpenAPI document (#26).
- Active sessions: `GET /api/me/sessions` lists active sessions with user agent, approximate IP, last use and the current flag, `DELETE /api/me/sessions/:id` ends one of the own sessions (clearing the cookie when it is the current one, `NOT_FOUND` for other users' ids) and `DELETE /api/me/sessions` ends every session except the current one (#28).
- Login, logout and lockout: `POST /api/auth/login` issues a new session and answers `INVALID_CREDENTIALS` identically for wrong passwords and unknown emails (dummy hash verification), `POST /api/auth/logout` revokes the session and always answers 204, failures are stored in Postgres (`login_failures`) with 5 failures per email in 15 minutes giving `ACCOUNT_LOCKED` and 20 per IP giving `RATE_LIMITED`, both with `Retry-After`, and a reusable `loginAttempts.confirmPassword` shares the same counter with later password confirmations (#27).
