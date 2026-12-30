# Phase 3 — Service Catalog, Booking Workflow & Therapist Assignment

Status: **implemented for local/CI verification only — not production-ready.**
Phase 3 builds on the Phase 2 identity/RBAC/audit foundation (`PHASE_2_IDENTITY_AUTH.md`) without
changing earlier auth contracts, sessions, or migrations.

## 1. Scope delivered

| Area | Status | Notes |
| --- | --- | --- |
| Service catalog (admin-managed) | PASS | `GET/POST/PATCH /api/services`, active/inactive visibility, snapshot fields on booking |
| Booking lifecycle | PASS | Create (with `Idempotency-Key`), list, detail, status transitions, cancel, reschedule |
| Therapist assignment | PASS | First assign + reassign with mandatory reason, slot conflict check, assignment history |
| Booking status & assignment history | PASS | `BookingStatusHistory` and `Assignment` tables, exposed in booking detail per role |
| Transactional audit | PASS | Service/booking writes and audit records commit or roll back together |
| RBAC / object authorization | PASS | Explicit `@Roles` + `AccessPolicy` on every new endpoint; 6-role matrix verified in E2E |
| Web back-office (ADMIN/SUPERADMIN) | PASS (build + typecheck only) | Catalog + booking operations; tokens held in React memory only |
| Mobile (CUSTOMER/FISIOTERAPIS) | PASS (typecheck only) | Catalog, booking create/detail/cancel/reschedule, therapist status updates; tokens in memory only |
| Browser/emulator runtime E2E | NOT IMPLEMENTED | No Playwright/Detox run; frontend verified by typecheck/build and contract reading |
| Production hardening/ops | BLOCKED | See section 9 |

## 2. API endpoints

Base path `/api`. All endpoints require a valid Bearer session except the existing Phase 1/2 public
auth/health routes. Error shapes follow Nest conventions; 403 responses use `{ "message": "Akses ditolak" }`
after an `ACCESS_DENIED` audit record.

### Service catalog

| Method | Path | Caller | Body / query | Success | Errors |
| --- | --- | --- | --- | --- | --- |
| GET | `/services` | CUSTOMER, FISIOTERAPIS, ADMIN, SUPERADMIN | `?includeInactive=true` (ADMIN/SUPERADMIN only) | 200 list (active only by default, name asc, max 200) | 400 invalid query, 403 |
| GET | `/services/:id` | CUSTOMER, FISIOTERAPIS, ADMIN, SUPERADMIN | UUID path | 200 service | 404 unknown/inactive (non-admin), 403 |
| POST | `/services` | ADMIN, SUPERADMIN | `{name (2–120), description? (≤2000), durationMinutes (int 1–1440), priceIdr (int 0–1e9), active?}` | 201 service | 400, 403 |
| PATCH | `/services/:id` | ADMIN, SUPERADMIN | Partial of above; empty body → 400 | 200 service | 400, 403, 404 |

No hard delete; deactivate with `PATCH {active:false}`. Existing bookings keep their snapshots
(`serviceNameSnapshot`, `serviceDurationMinutesSnapshot`, `serviceDescriptionSnapshot`, `priceSnapshotIdr`)
when the catalog changes later. Service records contain no clinical claims, diagnosis or protocol data.

### Booking & assignment

| Method | Path | Caller | Body / headers | Success | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/bookings` | CUSTOMER | `{serviceId, scheduledAt (ISO), address (8–300), notes? (≤1000)}`; optional `Idempotency-Key` (8–128, `[A-Za-z0-9._:-]`) | 201 booking (or existing booking on same-key replay) | 400, 404 inactive/unknown service, 409 slot conflict / key reused with different payload |
| GET | `/bookings` | CUSTOMER (own), FISIOTERAPIS (assigned), ADMIN, SUPERADMIN | — | 200 list, scheduledAt desc, max 100 | 403 |
| GET | `/bookings/:id` | CUSTOMER (own), FISIOTERAPIS (assigned), ADMIN, SUPERADMIN | UUID path | 200 booking + `statusHistory`; ADMIN/SUPERADMIN also `assignmentHistory` | 403, 404 |
| PATCH | `/bookings/:id/status` | ADMIN/SUPERADMIN, assigned FISIOTERAPIS | `{status: 'CONFIRMED' \| 'IN_PROGRESS' \| 'COMPLETED', reason? (≤500)}` | 200 booking | 400 bad enum, 403 role/assignment/transition, 404 |
| POST | `/bookings/:id/cancel` | CUSTOMER (own), ADMIN, SUPERADMIN | — | 200 booking (`CANCELLED`, `therapistId: null`) | 403 status/role/ownership, 404 |
| POST | `/bookings/:id/reschedule` | CUSTOMER (own), ADMIN, SUPERADMIN | `{scheduledAt (ISO, future, differs)}` | 200 booking | 400, 403, 404, 409 customer or therapist slot conflict |
| POST | `/bookings/:id/assign` | ADMIN, SUPERADMIN | `{therapistId, reason? (≤500)}` | 200 booking (`ASSIGNED`) | 400 invalid input/therapist role or missing reassign reason, 403, 404, 409 inactive therapist / slot conflict / invalid booking state / same therapist |
| GET | `/users/therapists` | ADMIN, SUPERADMIN | — | 200 array `{id, fullName}` of ACTIVE FISIOTERAPIS, name asc | 403 |

`Idempotency-Key` is optional for backward compatibility with the Phase 2 contract. When supplied,
the same key and identical payload `(serviceId, scheduledAt, address, notes)` replays the existing booking
with 201 and no extra booking/history/audit row; a different payload returns 409. Concurrent requests
for the same customer are serialized by locking the customer row.

### Status model and transitions

Statuses: `REQUESTED → CONFIRMED → ASSIGNED → IN_PROGRESS → COMPLETED`; `CANCELLED` from
`REQUESTED/CONFIRMED/ASSIGNED`.

| Transition | Trigger | Allowed actor |
| --- | --- | --- |
| `null → REQUESTED` | `POST /bookings` | CUSTOMER |
| `REQUESTED → CONFIRMED` | `PATCH /bookings/:id/status` | ADMIN, SUPERADMIN |
| `CONFIRMED → ASSIGNED` | `POST /bookings/:id/assign` (first assignment) | ADMIN, SUPERADMIN |
| `ASSIGNED → ASSIGNED` (therapist change) | `POST /bookings/:id/assign` with `reason` | ADMIN, SUPERADMIN |
| `ASSIGNED → IN_PROGRESS` | `PATCH /bookings/:id/status` | assigned FISIOTERAPIS, ADMIN, SUPERADMIN |
| `IN_PROGRESS → COMPLETED` | `PATCH /bookings/:id/status` | assigned FISIOTERAPIS, ADMIN, SUPERADMIN |
| any cancellable → `CANCELLED` | `POST /bookings/:id/cancel` | owning CUSTOMER, ADMIN, SUPERADMIN |

Invalid transitions, wrong role, and non-assigned therapist attempts are denied by `AccessPolicy`
with 403 and an `ACCESS_DENIED` audit entry. There is no direct `ASSIGNED` transition through
`PATCH /status`; `CANCELLED` is only reachable through `/cancel`.

### Reschedule and cancel rules

- Reschedule requires a future `scheduledAt` different from the current one and booking status
  `REQUESTED`, `CONFIRMED` or `ASSIGNED`; it re-checks both customer slot overlap and, when assigned,
  therapist slot overlap in the same transaction. It does not add a status-history row (status is unchanged).
- Cancel ends any active assignment (`endedAt` set, `endedReason = 'BOOKING_CANCELLED'`), clears
  `therapistId`, records history and audit in one transaction. Cancelling releases both customer and
  therapist schedule slots.
- Completing a booking (`IN_PROGRESS → COMPLETED`) ends its active assignment
  (`endedReason = 'BOOKING_COMPLETED'`) in the same transaction.
- Slot conflict uses half-open intervals `[scheduledAt, scheduledAt + duration)` across non-terminal
  bookings (`status NOT IN ('CANCELLED','COMPLETED')`), using the booking's duration snapshot when present.
- Assignment concurrency: `POST /bookings/:id/assign` locks the booking row and then the therapist
  user row, re-reading the therapist's `role` and `status` from the database after the lock before
  writing. User role and status changes lock the target user row first; a change that would leave a
  `FISIOTERAPIS` with active assignments (role to non-`FISIOTERAPIS` or status to non-`ACTIVE`) is
  rejected with `409`, so concurrent role/status changes and assignments are serialized and cannot
  produce an assignment to a non-therapist or inactive account.

### Audit actions

New audit actions (all recorded transactionally with the state change, metadata contains no address,
notes, service description or secrets): `SERVICE_CREATED`, `SERVICE_UPDATED`, `BOOKING_CREATED`,
`BOOKING_STATUS_CHANGED`, `BOOKING_ASSIGNED`, `BOOKING_REASSIGNED`, `BOOKING_CANCELLED`,
`BOOKING_RESCHEDULED`. Denials continue to write `ACCESS_DENIED` with reason codes
(`ROLE_NOT_ALLOWED`, `NOT_BOOKING_OWNER`, `NOT_ASSIGNED_THERAPIST`, `INVALID_STATUS_TRANSITION`,
`INVALID_BOOKING_STATUS`, `INCLUDE_INACTIVE_NOT_ALLOWED`).

## 3. RBAC matrix (6 roles)

| Capability | CUSTOMER | FISIOTERAPIS | ADMIN | FAT | MANAGEMENT | SUPERADMIN |
| --- | --- | --- | --- | --- | --- | --- |
| List active services | ✓ | ✓ | ✓ | ✗ 403 | ✗ 403 | ✓ |
| List services incl. inactive | ✗ 403 | ✗ 403 | ✓ | ✗ 403 | ✗ 403 | ✓ |
| View active service detail | ✓ | ✓ | ✓ | ✗ 403 | ✗ 403 | ✓ |
| Create / update service | ✗ 403 | ✗ 403 | ✓ | ✗ 403 | ✗ 403 | ✓ |
| Create booking | ✓ (self) | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |
| List bookings | own only | assigned only | all | ✗ 403 | ✗ 403 | all |
| View booking detail | own only | assigned only | all + assignment history | ✗ 403 | ✗ 403 | all + assignment history |
| Change status (`CONFIRMED`/`IN_PROGRESS`/`COMPLETED` per map) | ✗ 403 | own assignments only | per map | ✗ 403 | ✗ 403 | per map |
| Cancel booking | own only | ✗ 403 | cancellable states | ✗ 403 | ✗ 403 | cancellable states |
| Reschedule booking | self only | ✗ 403 | ✓ | ✗ 403 | ✗ 403 | ✓ |
| Assign / reassign therapist | ✗ 403 | ✗ 403 | ✓ | ✗ 403 | ✗ 403 | ✓ |
| Therapist directory | ✗ 403 | ✗ 403 | ✓ | ✗ 403 | ✗ 403 | ✓ |

FAT and MANAGEMENT remain fail-closed on raw catalog/booking data until the payment-reference and
de-identified aggregate views are designed and approved.

## 4. Database changes (additive migrations)

Migration `prisma/migrations/20261229090000_phase3_booking_workflow/migration.sql`
(applied only via `prisma migrate deploy`; no `migrate reset`, `db push`, DROP or TRUNCATE):

- `Booking`: nullable `serviceNameSnapshot`, `serviceDurationMinutesSnapshot`,
  `serviceDescriptionSnapshot`, `idempotencyKey` (`VarChar(128)`) + unique `(customerId, idempotencyKey)`.
- `BookingStatusHistory`: `id`, `bookingId` (Cascade), `fromStatus?`, `toStatus`, `changedById?` (SetNull),
  `reason?`, `createdAt`; index `(bookingId, createdAt)`.
- `Assignment`: `id`, `bookingId` (Cascade), `therapistId`/`assignedById` (Restrict), `reason?`,
  `assignedAt`, `endedAt?`, `endedReason?`; indexes `(bookingId, assignedAt)`, `(therapistId, assignedAt)`;
  raw partial unique index `Assignment_active_booking_key` on `(bookingId) WHERE endedAt IS NULL`.
- Backfill: existing bookings get service snapshot fields copied from their service, and one initial
  status-history row (`fromStatus NULL`, `toStatus = current status`, reason `MIGRATED_EXISTING_BOOKING`).
- Seed (`prisma/seed.mjs`) populates snapshot fields for seeded synthetic bookings. All data is synthetic.

Migration `prisma/migrations/20261230120000_phase3_assignment_hardening/migration.sql`
(hardening, non-destructive):

- `Assignment.assignedById` becomes nullable so legacy `Booking.therapistId` rows can be backfilled
  without fabricating an actor identity. Legacy rows store `assignedById = NULL`,
  `reason = 'MIGRATED_LEGACY_ASSIGNMENT'`.
- Backfill audits legacy bookings with `therapistId IS NOT NULL` and no `Assignment` row yet:
  non-terminal legacy bookings get one active row; legacy terminal bookings (`CANCELLED`/`COMPLETED`)
  get an ended row with `endedReason = 'MIGRATED_LEGACY_TERMINAL_BOOKING'`, so the partial active
  unique index remains consistent. Existing active assignment rows on terminal bookings are closed.
- Historical timestamps are best-effort approximations from the legacy booking row (`assignedAt =
  Booking.createdAt`, terminal `endedAt = Booking.updatedAt`); the legacy schema did not record the
  real assignment time or assigning actor. Bookings that already had an assignment row are skipped.
- The partial unique index `Assignment_active_booking_key` is preserved and verified by the
  migration test (duplicate active assignment insertion fails with a unique violation).

Verified on local isolated PostgreSQL (`ksbone_phase3_test`, `127.0.0.1:55432`):
`prisma migrate deploy` applied all 4 migrations and `prisma migrate status` reported up to date.

## 5. Web back-office (ADMIN / SUPERADMIN)

- Login screen with Indonesian copy; `ADMIN`/`SUPERADMIN` enter the workspace; all other roles
  (including `FAT`, `MANAGEMENT`) receive an "Akses ditolak" notice, are logged out server-side,
  and never fetch or render booking/catalog data.
- Access and refresh tokens are kept only in React state/refs (no `localStorage`, `sessionStorage`
  or cookies). A 401 triggers one refresh attempt (single-flight); failed refresh clears the session.
- Tabs: **Katalog Layanan** (list incl. inactive, create/edit, deactivate/reactivate, no hard delete)
  and **Booking** (list, detail with snapshots, status/assignment history, confirm, assign/reassign
  with reason validation, start, complete, cancel with confirmation, reschedule).
- Validation results: `pnpm --filter @ksbone/web typecheck` and `pnpm --filter @ksbone/web build` PASS.

## 6. Mobile (CUSTOMER / FISIOTERAPIS)

- Login and role-specific home. Non-mobile roles see only an access notice and logout; protected
  routes redirect them away. Tokens live in module memory only (no SecureStore/AsyncStorage), so
  app restart requires login again.
- CUSTOMER: active catalog list, service detail, booking form (ISO 8601 future time, address 8–300,
  notes ≤1000, `Idempotency-Key` per submission), booking list/detail, cancel confirmation, reschedule,
  status history.
- FISIOTERAPIS: assigned booking list, detail, start/finish status actions (`ASSIGNED → IN_PROGRESS → COMPLETED`).
- Validation result: `pnpm --filter @ksbone/mobile typecheck` PASS. No runtime emulator/device test.

## 7. Automated tests

- `apps/api/test/booking-unit.test.mjs`: 4 tests covering policy rules for service read/manage,
  therapist directory, assignment, reschedule and status-transition matrix (including denial reasons/audit).
- `apps/api/test/booking-e2e.test.mjs`: 10 tests against isolated local PostgreSQL:
  catalog CRUD/RBAC/snapshot immutability, booking create/idempotency/validation,
  customer slot conflicts and concurrent double-booking (1×201 + 1×409, 1 row),
  assignment/reassignment/history/conflict, status transition matrix, reschedule rules/conflicts,
  cancel/assignment cleanup/slot release, 6-role endpoint isolation, transaction rollback when audit
  insertion fails (injected via monkeypatch), and audit metadata privacy/sanitization.
- `apps/api/test/booking-hardening-e2e.test.mjs`: 3 tests covering the assignment/role/status
  concurrency race (post-lock therapist role/status revalidation, serialized concurrent role change
  rejected while an active assignment exists, active assignment blocking suspension/demotion until
  completion ends it).
- `apps/api/test/migration-legacy-assignment.test.mjs`: 1 test applying pre-hardening migrations into
  a temporary schema, inserting synthetic legacy rows (`Booking.therapistId` with no `Assignment`,
  existing assignment, terminal booking with stale active assignment, no-therapist booking), then
  deploying the hardening migration and asserting nullable actor backfill, timestamps/reasons, no
  duplicate backfill, active-assignment partial unique index, and migration history.
- Test suite result on local Node v24.19.0: **74 tests, 74 pass, 0 fail, 0 skipped**
  (56 pre-existing Phase 1/2 tests + 4 booking unit + 10 booking E2E + 3 hardening E2E + 1 legacy
  migration). CI runs Node 22 + PostgreSQL 17.

## 8. Known limitations / risks

- Real-time concurrency tests cover customer-side locking and idempotent replay on a single API instance;
  multi-instance/distributed locking behavior was not load-tested.
- The partial unique index `Assignment_active_booking_key` is raw SQL and must be kept in sync if the
  `Assignment` model changes (Prisma does not model partial indexes).
- Legacy assignment backfill cannot recover the original assigning actor or exact assignment time;
  those rows have `assignedById = NULL` and approximate timestamps, and the web detail shows
  "Tidak tercatat (migrasi data lama)" for the actor. The UI/history should not treat these rows as
  proof of who authorized the historical assignment.
- Seed `bookingCompleted` (`Booking.therapistId` set, terminal status) is created after migrations;
  it does not have an `Assignment` row unless created by application workflow. (Synthetic seed only.)
- `GET /bookings` and `GET /services` are capped (100 and 200 rows) with no pagination yet.
- Reschedule does not create a `BookingStatusHistory` row (status unchanged); the audit event is the
  only record of the time change.
- Frontends were verified by typecheck/build only, not browser/emulator E2E against a running API.
- In-memory rate limiting remains single-process; no CSRF/cookie session flow exists (Bearer tokens in memory).

## 9. Open stakeholder decisions (BLOCKED — not invented)

Official service catalog and tariffs, physiotherapist credentialing SOP, service-area/travel eligibility,
therapist compensation, commercial cancellation/reschedule/refund policy, OTP/MFA and account recovery,
distributed rate limiting/account lockout, cookie/CSRF strategy, clinical break-glass access,
FAT payment-reference view and MANAGEMENT aggregate view, UU PDP retention/deletion policy,
third-party integrations (payment, WhatsApp, Maps) and production hosting/backup remain undecided.

## 10. Remaining work (NOT IMPLEMENTED in Phase 3)

- Service-area eligibility and travel checks; therapist availability calendars beyond conflict detection.
- Payment/deposit handling, refunds, cancellation fees.
- Clinical records, encounters, notes and break-glass access.
- FAT payment-reference endpoints and MANAGEMENT aggregated reporting.
- Pagination, distributed locking/rate limiting, production observability and deployment.
