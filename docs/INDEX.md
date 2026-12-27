# Document index

The project's standard document pack (decision `decision-2026-12-26-project-document-pack`). Each document is present (linked), a stub with its owner, or n/a with a reason. Owners fill their own on their next pass; prompts: `playbooks/standards/doc-pack/<KEY>.md` in the AgenticOS repo.

| # | Key | Document | Status | Where, owner or reason |
|---|---|---|---|---|
| 1 | PRD | Product requirements | stub | Owner: PM. Today: business cases in Jira and PM envelopes, none in this repo |
| 2 | DESIGN | UI and UX design | stub | Owner: Tech Lead. Today: nothing |
| 3 | ARCHITECTURE | Architecture | present | [docs/adr](adr) |
| 4 | DATABASE | Database | present | [apps/api/alembic/versions](../apps/api/alembic/versions), [ADR-007](adr/ADR-007-migration-execution-strategy.md), [ADR-008](adr/ADR-008-migration-execution-strategy-v2.md) |
| 5 | API | API | stub | Owner: Tech Lead. Today: routes in [apps/api/presentation](../apps/api/presentation) only; no API document |
| 6 | AGENTS | Agents | stub | Owner: Tech Lead. Today: pipeline roles named in [CLAUDE.md](../CLAUDE.md); agent definitions live in gforce |
| 7 | README | README | stub | Owner: Project Manager. Today: [apps/web/README.md](../apps/web/README.md) only; no root README |
| 8 | PLAN | Plan | stub | Owner: PM, then the Project Manager. Today: backlog in Jira, per-story release plans in [docs/deployment](deployment) |
| 9 | SETUP | Setup | stub | Owner: Release Pro. Today: frontend steps in [apps/web/README.md](../apps/web/README.md), hosting in [ADR-005](adr/ADR-005-deployment-architecture.md); no API or database setup |
| 10 | FEATURES | Features | present | [tests/features](../tests/features) |
| 11 | SECURITY | Authentication and security | present | [ADR-004](adr/ADR-004-authentication-strategy.md), [ADR-009](adr/ADR-009-login-session-management.md), [ADR-010](adr/ADR-010-transaction-amount-validation.md), [ADR-016](adr/ADR-016-oauth-authentication-strategy.md), [ADR-017](adr/ADR-017-session-persistence-silent-refresh.md), [docs/threat-models](threat-models) |
| 12 | MCP | MCP connection | stub | Owner: Release Pro. Today: nothing |
| 13 | INTEGRATIONS | Integrations | stub | Owner: Tech Lead. Today: Google and Apple sign-in in [ADR-016](adr/ADR-016-oauth-authentication-strategy.md), hosting in [ADR-005](adr/ADR-005-deployment-architecture.md); no integrations document |
| 14 | TESTING | Testing | present | [docs/qa](qa), [ADR-018](adr/ADR-018-e2e-execution-and-allure-publishing.md), [tests](../tests) |
| 15 | DEBUGGING | Debugging | stub | Owner: Release Pro. Today: rollback sections in the release plans and deploy records in [docs/deployment](deployment) only |
