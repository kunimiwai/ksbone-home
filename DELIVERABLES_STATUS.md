# KSBONE Home — Deliverables Status

Last update: 29 December 2026.

## Imported into GitHub main
- Root pnpm/Turborepo workspace configuration and local PostgreSQL Compose file.
- `apps/api`: NestJS health-check scaffold and package configuration.
- `apps/mobile`: Expo Router mobile shell.
- `apps/web`: Next.js back-office shell.
- `packages/contracts`: six-role constants and shared role types.
- `packages/tsconfig`: shared TypeScript base.
- `docs/engineering`: architecture decisions and implementation status.
- `reference/phase-2-identity`: preserved Phase 2 Prisma/authentication/access-control source snapshot and acceptance/security notes.

## Not yet imported / pending
- Full Specification Pack v1 documents (PRD, architecture, database design, RBAC, API contract, workflows, security policy, pricing, marketing, roadmap, acceptance criteria, open decisions, design system, Basecamp handoff) are not yet organized under `docs/specification`.
- CI workflow and all original root scaffold metadata need a final inventory check.
- Phase 2 identity implementation has not been integrated into active `apps/api`.

## Known implementation limitations
- Active API only exposes a health endpoint; no authentication or business endpoints.
- Mobile and web are visual starter shells only.
- Shared role constants are descriptive, not authorization enforcement.
- Prisma schema/migrations are not configured in active API.
- Phase 2 snapshot is reference-only: its session tokenHash stores tokenId rather than a hash; domain guard is not wired globally; no tests, refresh-token rotation, MFA/OTP, throttling, account recovery, or object-level authorization.
- No build, typecheck, integration, E2E, security, or restore tests have been run in this environment.

## Readiness
**PARTIAL — repository source scaffold imported; not validated and not safe for real patient or production use.**
