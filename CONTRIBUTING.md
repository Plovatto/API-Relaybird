# Contributing to Relaybird API

Thanks for your interest. This guide covers how work flows from an issue to a merged pull request.

## Before you start

- Open or pick an issue first. One issue = one branch = one pull request.
- Requirements have stable IDs (`RF-`, `RN-`, `SEG-`, `RNF-`, `PRIV-`). Cite them in issues, commits, test names and pull requests.
- Use the Node version in `.nvmrc` and install with `npm ci`.

## Branches

- `main` is always green and deployable. Nobody commits to it directly.
- Branch from an up-to-date `main`: `git switch main && git pull && git switch -c <branch>`.
- Name: `<type>/<short-kebab-description>-api`, with type in `feature`, `fix`, `chore`, `docs`, `test`, `refactor`, `perf`, `ci`. Example: `feature/document-ingestion-api`.

## Commits

- Atomic: one logical change each; the project builds and its tests pass at every commit.
- Format: gitmoji + Conventional Commits, in English, lowercase, imperative, subject up to 72 characters, no trailing period. Example: `:bug: fix: reject expired invite tokens`.
- Common pairs: `:sparkles: feat`, `:bug: fix`, `:recycle: refactor`, `:white_check_mark: test`, `:memo: docs`, `:wrench: chore`, `:construction_worker: ci`, `:zap: perf`, `:lock: fix` (security), `:card_file_box: feat` (migration).
- Body, when the why is not obvious: what and why, then `Refs #<issue>` and the requirement IDs, e.g. `Covers RF-DOC-06, RN-20`.
- Stage specific files and review `git diff --staged`. Never commit secrets, `.env` files, build output, `node_modules`, coverage or editor files.
- Before opening a pull request, fold fixups into the commits they fix (`git commit --fixup <sha>`, then `git rebase -i --autosquash main`). No "wip" or "fix typo" commits.
- Never rewrite `main` history. Force-push only to your own branch, with `--force-with-lease`. Never bypass checks (`--no-verify`).

## Pull requests

- Title in the commit format. The body follows the pull request template: what changed, details, tests, requirement IDs and `Closes #<issue>`.
- Keep them small and focused (aim under ~400 changed lines; split otherwise). Open as draft while in progress.
- Labels: type (`feature`, `bug`, `chore`, `docs`), area (`api`, `web`), plus `security` and `api-contract` when they apply. Each phase of the roadmap is a milestone.
- Merged with a merge commit, only after CI passes.

## Checks

Run these before asking for review; CI runs them too:

- `npm run lint`
- `npm run check:dead` (unused files, exports and dependencies)
- `npm run check:dupes` (copied blocks of code)
- `npm run check:arch` (circular imports, orphan files and layer rules)
- `npm run typecheck`
- `npm test`
- `npm run test:pg`
- `npm run build`

New behavior needs tests. Every business rule (`RN-xx`) and security control (`SEG-xx`) has at least one test with its ID in the test name. Tests are never skipped, focused or loosened to get a green run. Real AI providers never run in tests or CI.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
