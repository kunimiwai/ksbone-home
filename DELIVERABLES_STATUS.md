# KSBONE Home — Deliverables Status

Last verified: 29 December 2026.

## Repository foundation
- Public repository: https://github.com/kunimiwai/ksbone-home
- Default branch: `main`.
- pnpm/Turborepo workspace and app folders: API, mobile, web, shared contracts, shared TypeScript config.
- PostgreSQL Compose service for local development.
- Product and engineering documentation retained under `docs/`.
- Root README includes local setup, environment preparation, and readiness boundaries.
- Contributor guidance, security reporting guidance, pull-request template, bug/feature issue forms, and Dependabot configuration are present.
- `.gitignore` excludes environment files, dependency directories, build outputs, and logs; `.env.example` files remain trackable.

## Active application scaffold
- API: NestJS with Prisma schema, initial identity/session endpoints, and booking request/list/cancel endpoints. This is an early implementation scaffold, not a complete or security-accepted domain API.
- Mobile: Expo Router shell for CUSTOMER and FISIOTERAPIS.
- Web: Next.js shell for ADMIN, FAT, MANAGEMENT, and SUPERADMIN.
- Shared role contracts and TypeScript base configuration are present.
- Prisma schema syntax was corrected after CI exposed invalid one-line block formatting.
- BookingsModule now imports AuthModule so the exported AuthGuard is available in its Nest module scope.
- API environment template documents DATABASE_URL, JWT_ACCESS_SECRET, CORS_ORIGIN, and PORT.

## CI and verification
- GitHub Actions CI runs on pull requests and pushes to `main`.
- CI installs dependencies, runs workspace typecheck, builds API, and builds web.
- Workspace typecheck passed on commit `cdc7346b7130b33614b380c5d80c005a346abb78`.
- The expanded install/typecheck/API build/web build workflow completed successfully on 29 December 2026 for commit `08597a20b524a80b480b4cf783806e516098cddc` (GitHub Actions run `52447541679`).
- No local device build, end-to-end test suite, database migration deployment, or production runtime test was performed in this setup pass.

## Remaining repository-level limitations
- No committed `pnpm-lock.yaml` yet; CI currently installs with `--no-frozen-lockfile`. A manual GitHub Actions workflow, `.github/workflows/bootstrap-lockfile.yml`, has been added to generate the lockfile in lockfile-only mode and open a dedicated pull request. Run it after this workflow is merged; merge the generated lockfile PR only after CI passes.
- The `main` branch is currently unprotected. Configure branch protection/rulesets in GitHub repository settings to require CI checks and review before merging.
- GitHub secret scanning / push protection availability and settings have not been verified.
- Dependabot configuration is committed; alerts and update PR behavior still need confirmation in repository settings.
- CI currently validates typecheck and builds; automated unit/integration/e2e tests and lint rules remain to be added.

## Product and operational limitations
- No production deployment, production secrets, production database, real patient data, clinical UAT, privacy/legal approval, backup restore drill, or incident-response exercise has been performed.
- Full server-side RBAC and object-level authorization, secure refresh/logout lifecycle, rate limiting, clinical record governance, consent, payment integration, monitoring, and operational workflows remain incomplete.
- Clinical protocols, consent/legal text, pricing, and service policies require approval by the responsible stakeholders.
- The original 72-file ZIP has not been verified as byte-for-byte imported into this repository; the committed documentation/foundation is a reconstructed repository baseline.

## Readiness decision
**READY TO BEGIN CONTROLLED DEVELOPMENT — WITH LIMITATIONS.**

The repository can be cloned, dependencies installed, local PostgreSQL started, and the API/web/mobile scaffolds developed. This status does not mean feature-complete, clinically approved, secure for real patient data, or production-ready. Before team-scale protected merging, enable branch protection and merge the generated pnpm lockfile only after its CI checks pass.
