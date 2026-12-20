## Summary
<!-- What does this change and why? Link the issue: Closes #123 -->

## Domain(s) affected
- [ ] Procurement / suppliers  - [ ] Goods receipt / inventory ledger  - [ ] BOM / MRP
- [ ] Work orders / production - [ ] Quality / dispatch               - [ ] Auth / permissions
- [ ] Integrations / jobs      - [ ] Analytics (FastAPI)               - [ ] Infra / CI

## Checklist
- [ ] Business rules enforced in the API/service (not only the UI)
- [ ] Stock changes go through `postLedger()`; no ledger UPDATE/DELETE
- [ ] New migration is additive and follows the sequencing rules in DATABASE_DESIGN.md
- [ ] Tests added: success path, invalid input, authorization/boundary, failure path
- [ ] OpenAPI route table (`apps/api/src/openapi.ts`) updated — contract test passes
- [ ] No secrets, `.env` files or real personal data committed
- [ ] Docs updated (README / runbook / CHANGELOG)

## Evidence
<!-- Test output, screenshots, or API calls -->
