# System Architecture

## Logical topology
- Expo React Native mobile client: CUSTOMER and FISIOTERAPIS.
- Next.js web back-office: ADMIN, FAT, MANAGEMENT and SUPERADMIN.
- NestJS API: authentication, authorization, domain services and integrations.
- PostgreSQL: transactional source of truth.
- Object storage: private clinical attachments and consent documents; signed short-lived access only.
- Background worker/queue: notifications, reminders, payment callbacks and scheduled jobs.
- Observability: structured redacted logs, metrics, traces and alerting.

## Architectural boundaries
Mobile and web clients must not connect directly to PostgreSQL. All business rules and authorization are enforced by the API. The API is the authoritative source for price, booking state, therapist assignment and payment state.

Clinical and finance domains have separate service modules, policies and data projections. Management receives aggregate reporting views only. Integrations are isolated behind provider adapters.

## Suggested monorepo
```text
apps/api
apps/mobile
apps/web
packages/contracts
packages/tsconfig
docs/specification
reference/phase-2-identity
```

## Deployment environments
Development, staging and production must use separate databases, credentials, storage buckets and provider keys. Production secrets are injected through secret management and never committed. Migrations are applied through a reviewed deployment job with a tested rollback/forward-fix plan.

## Reliability
Use health/readiness endpoints, bounded retries, idempotency keys for payment callbacks and booking creation, durable notification jobs, database backups and documented restore drills.
