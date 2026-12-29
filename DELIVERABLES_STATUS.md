# KSBONE Home — Deliverables Status

Last update: 29 December 2026.

## Committed to GitHub main
- pnpm/Turborepo monorepo root configuration and local PostgreSQL Compose.
- `apps/api`: NestJS health endpoint and API package scaffold.
- `apps/mobile`: Expo Router mobile shell for CUSTOMER/FISIOTERAPIS.
- `apps/web`: Next.js back-office shell for ADMIN/FAT/MANAGEMENT/SUPERADMIN.
- `packages/contracts`: six role constants and shared role types.
- `packages/tsconfig`: shared TypeScript base.
- `docs/engineering`: architecture decisions and implementation status.
- `docs/specification`: product requirements, architecture, logical data design, RBAC, API resource map, workflows, security/privacy, acceptance criteria, operating/pricing assumptions, roadmap, design system, integration decisions and pilot/support plan.
- `reference/phase-2-identity`: preserved Phase 2 Prisma/authentication/access-control snapshot for review; not wired into active API.
- `.github/workflows/ci.yml`: initial install and typecheck workflow.

## Not yet delivered
- Full original 72-file ZIP contents have not been byte-for-byte imported. Current repository contains a reconstructed, documented foundation rather than a verified extraction of every original artifact.
- Original detailed Specification Pack and Basecamp handoff have not been recovered/imported verbatim.
- Active API authentication, business modules, Prisma schema/migrations and database integration are not implemented.
- Mobile and web remain starter shells; no booking, clinical, finance or management screens are implemented.
- CI workflow has been corrected for pnpm version selection and absent lockfile cache; latest run is pending verification.

## Security/integration limitations
- Phase 2 identity is reference-only. Its `AuthSession.tokenHash` stores tokenId rather than a cryptographic hash; domain guard is not globally wired; no refresh-token rotation, MFA/OTP, throttling, recovery or object-level authorization tests.
- No real patient data, production credentials or production database may be used.
- Pricing, clinical protocols, consent/legal text, provider choices and service policies remain subject to management, clinical and legal approval.

## Validation status
- GitHub repository file existence verified for active API, mobile, web, contracts, specification and reference snapshot.
- CI build/typecheck result: pending; no local install/build/test was executed in this session.
- No production deployment, security audit, clinical UAT, backup restore drill or operational acceptance has been performed.

## Overall readiness
**PARTIAL — repository foundation and specification draft are committed. Not production-ready and not approved for real patient data.**
