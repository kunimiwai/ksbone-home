# KSBONE Home

Platform home-visit physiotherapy and rehabilitation for KS Bone Wellness.

## Product surfaces

- **Mobile (Expo / React Native):** CUSTOMER and FISIOTERAPIS.
- **Web back-office (Next.js):** ADMIN, FAT, MANAGEMENT, SUPERADMIN.
- **API (NestJS):** shared application API.
- **Data:** PostgreSQL with Prisma ORM.
- **Workspace:** pnpm + Turborepo monorepo.

## Repository map

```text
apps/
  api/       NestJS API, Prisma schema, initial identity and booking foundation
  mobile/    Expo Router mobile application shell
  web/       Next.js back-office application shell
packages/
  contracts/ Shared role constants and types
  tsconfig/  Shared TypeScript configuration
docs/
  engineering/   Architecture decisions and implementation status
  specification/ Product, technical, security, and operational specifications
reference/
  phase-2-identity/ Preserved reference snapshot; not the active auth implementation
.github/
  workflows/ CI validation
  ISSUE_TEMPLATE/ Issue forms
```

## Requirements

- Node.js 22+
- pnpm 12.31.0 (version declared in `packageManager` in root `package.json`)
- Docker Desktop / Docker Engine with Compose

## Local setup

Run from the repository root.

### 1. Install dependencies

```bash
corepack enable
pnpm install
```

### 2. Configure API environment

Copy `apps/api/.env.example` to `apps/api/.env`. Keep the copied file local; it is ignored by Git.

PowerShell:

```powershell
Copy-Item apps/api/.env.example apps/api/.env
```

macOS / Linux:

```bash
cp apps/api/.env.example apps/api/.env
```

Replace `JWT_ACCESS_SECRET` with a unique local secret before starting the API. Do not reuse production secrets.

### 3. Start local PostgreSQL

```bash
docker compose up -d postgres
```

The Compose service exposes PostgreSQL on host port `5441` and uses a named local-only volume. Do not point it at a shared or production database.

Apply database migrations and synthetic local seed (uses `DATABASE_URL` from `apps/api/.env`):

```bash
pnpm --filter @ksbone/api db:deploy
pnpm --filter @ksbone/api db:seed
```

Run the database integrity and authentication/RBAC tests against an explicit local `DATABASE_URL` (seed and tests refuse non-local database hosts):

```powershell
$env:DATABASE_URL = "postgresql://ksbone:local_only_change_me@localhost:5441/ksbone_home_dev?schema=public"
$env:JWT_ACCESS_SECRET = "local_test_only_jwt_secret_0123456789abcdef0123456789abcdef"
pnpm --filter @ksbone/api test
```

See `docs/engineering/PHASE_1_DATABASE_FOUNDATION.md` for schema decisions and `docs/engineering/PHASE_2_IDENTITY_AUTH.md` for authentication, sessions, RBAC, and stakeholder-blocked items.

### 4. Validate and start

```bash
pnpm typecheck
pnpm dev
```

Endpoints:

- API health: http://localhost:3001/api/health
- Web back-office: http://localhost:3000
- Mobile: Expo development server (open the terminal QR code with Expo Go or a development build).

You can also start an individual app:

```bash
pnpm --filter @ksbone/api dev
pnpm --filter @ksbone/web dev
pnpm --filter @ksbone/mobile dev
```

## Current implementation boundary

The repository is ready as a **development foundation**, not as a complete product. The active API implements reviewed migrations, Argon2id authentication, JWT access tokens with database-backed refresh rotation/reuse detection and revocation, global server-side RBAC and resource-ownership policies on implemented routes, audit logging, and basic per-process rate limiting. Mobile and web are application shells. MFA/OTP, account recovery, distributed rate limiting, break-glass clinical access, FAT payment-reference-only and MANAGEMENT aggregate views, clinical documentation, payment integration, production observability, backup/restore, and operational workflows remain to be implemented and tested (see `docs/engineering/PHASE_2_IDENTITY_AUTH.md`).

## Safety and readiness

**Not production-ready. Do not use real patient data, production credentials, or production databases.** Clinical protocols, consent/legal text, privacy/retention policy, pricing, and operational procedures require approval by the responsible clinical, management, and legal stakeholders. A passing CI check does not constitute clinical, security, or production acceptance.

## Working agreement

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Use pull requests for changes; never commit secrets, environment files, patient records, or database dumps.
