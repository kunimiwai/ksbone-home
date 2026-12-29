# KSBONE Home — Repository Contents

This repository is the source of truth for the KSBONE Home project.

## Current committed baseline
- `README.md`: project overview and architecture direction.

## Prepared deliverables (pending source import)
The following local deliverable sets have been assembled and reviewed for inventory. They are **not yet committed to this repository**:

1. **Specification Pack v1** — product requirements, architecture, API specification, database design, RBAC matrix, workflows, security policy, acceptance criteria, brand/design guidelines, business/pricing assumptions, implementation roadmap, marketing launch plan, open decisions, and Basecamp handoff.
2. **Engineering Foundation v0.1** — pnpm monorepo scaffold for Expo mobile, Next.js web, NestJS API, shared contracts/configuration, Docker Compose, CI workflow, and engineering notes.
3. **Phase 2 Identity Foundation v0.2** — Prisma identity schema, authentication/session scaffolding, role/access guards, patient consent and profile foundations, and security/acceptance notes.

## Integration status
- Repository initialization: committed.
- Specification and source deliverables: prepared locally, not imported.
- Dependency installation, build, typecheck, automated tests, migration, and runtime verification: not performed.
- The Phase 2 scaffold is not production-ready; its documented security and implementation gaps must be resolved before handling real patient data.

## Import order
1. Specification Pack v1 under `docs/specification/`.
2. Engineering Foundation at repository root.
3. Phase 2 Identity Foundation merged into `apps/api/` with conflicts reconciled (do not blindly overwrite the Engineering Foundation).
4. Install dependencies and run validation in an isolated development environment.
