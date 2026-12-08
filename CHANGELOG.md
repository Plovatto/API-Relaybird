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
