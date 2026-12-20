# Contributing

## Branching
* `main` — releasable, protected; tagged `vX.Y.Z` for releases.
* `develop` — integration branch.
* Work branches by domain: `feat/procurement-…`, `fix/inventory-…`, `chore/ci-…`, `docs/…`, `db/…` (migrations).
* Hotfix: branch from the release tag, PR to `main`, back-merge to `develop`.

## Commits
[Conventional Commits](https://www.conventionalcommits.org) with a domain scope: `feat(production): enforce resume-to-paused-state`, `fix(inventory): …`, `test(quality): …`, `docs: …`, `ci: …`, `chore(deps): …`.

## Pull requests
Use the PR template; one domain per PR when possible; CODEOWNERS review required; CI must be green. Schema changes: separate `db/` PR, additive migration, sequencing per DATABASE_DESIGN.md.

## Recommended branch protection (main)
Require PR + 1 approval (CODEOWNERS), dismiss stale approvals, require status checks: *Repository integrity*, *Lint, typecheck & frontend unit tests*, *API (Supertest)…*, *Python…*, *Dependency security scan*, *Docker build…*, *Playwright…*; require branches up to date; linear history; no force-push or deletion; signed commits optional.

## Local checks
```bash
npm run lint && npm run typecheck && npm test
cd services/analytics && ruff check . && pytest
```

## Rules of the codebase
* Business rules live in the API/service, never only in the UI.
* All stock changes go through `postLedger()`; ledger rows are never updated or deleted.
* New endpoints: add to `src/openapi.ts` (the contract test enforces it), add success / invalid / authz / failure tests.
* No secrets or real personal data in commits.
