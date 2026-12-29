# KSBONE Home

Platform home-visit physiotherapy and rehabilitation for KS Bone Wellness.

## Architecture
- **Mobile:** React Native + Expo for CUSTOMER and FISIOTERAPIS.
- **Web back-office:** Next.js for ADMIN, FAT, MANAGEMENT, SUPERADMIN.
- **API:** NestJS.
- **Data:** PostgreSQL; Prisma integration is pending in the active API.
- **Workspace:** pnpm + Turborepo monorepo.

## Repository map
```text
apps/
  api/       NestJS health-check foundation
  mobile/    Expo Router mobile shell
  web/       Next.js back-office shell
packages/
  contracts/ Shared role constants and types
  tsconfig/  Shared TypeScript configuration
docs/
  engineering/   Architecture decisions and implementation status
  specification/ Product and operational specifications (being organized)
reference/
  phase-2-identity/ Preserved Phase 2 identity implementation snapshot
```

## Quick start
Requirements: Node.js 22+ and pnpm 10+.

```bash
pnpm install
docker compose up -d postgres
pnpm dev
```

The apps are scaffolds, not a finished service. API health endpoint: `http://localhost:3001/api/health`; web: `http://localhost:3000`; mobile: run Expo from `apps/mobile`.

## Important safety and readiness status
This repository is **not production-ready** and must not be used with real patient data. Authentication, enforced server-side RBAC, object-level authorization, Prisma migrations, clinical workflows, payment workflows, audit/consent controls, backup/restore, monitoring, and clinical/legal approval remain incomplete.

The Phase 2 identity code is preserved under `reference/phase-2-identity` for review. It has known security/integration gaps and is deliberately not wired into the active API.
