# Contributing to KSBONE Home

## Development principles

- Keep changes focused and small; do not commit secrets, patient data, production exports, or real clinical records.
- Follow the product boundaries in `docs/specification`: CUSTOMER and FISIOTERAPIS are mobile actors; ADMIN, FAT, MANAGEMENT, and SUPERADMIN use the web back-office.
- Treat clinical workflows as safety-critical. Do not invent clinical protocols, diagnoses, treatment recommendations, consent language, or pricing policy in code.
- Preserve auditability for authentication, access control, booking, clinical, financial, and administrative actions.

## Branch and pull request workflow

1. Create a short-lived branch from `main` using `feat/`, `fix/`, `docs/`, or `chore/`.
2. Make one coherent change per pull request.
3. Run `pnpm install`, `pnpm typecheck`, and the relevant app build/test commands.
4. Describe scope, validation evidence, migration impact, security/privacy impact, and any unresolved risks in the pull request.
5. Do not merge failing checks. Use review for changes to authorization, clinical records, payments, migrations, and deployment.

## Local setup

- Node.js 22 or newer (use the CI Node version for parity).
- pnpm 12.31.0 (the version is declared in `packageManager` in root `package.json`).
- Docker with Compose for local PostgreSQL.
- Copy the relevant `.env.example` to an ignored local environment file and use local-only credentials.
- Never put environment files, tokens, database dumps, or patient data in Git.

## Database changes

- Commit Prisma schema changes and reviewed migrations together.
- Use only the local development database for local development.
- Never run destructive reset/push operations against shared or production databases.
- Include migration and rollback considerations in the pull request.

## Commit messages

Use Conventional Commit-style messages, for example `feat(api): add booking availability query`.
