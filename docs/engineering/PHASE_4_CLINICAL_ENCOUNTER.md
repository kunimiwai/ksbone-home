# Phase 4 — Clinical Encounter & Rehabilitation Progress

Status: **implemented for local/CI verification only — not production-ready.**
Phase 4 builds on the Phase 1–3 foundation (`PHASE_2_IDENTITY_AUTH.md`,
`PHASE_3_BOOKING_WORKFLOW.md`) without modifying earlier auth, booking, or assignment contracts.

## 1. Scope delivered

| Area | Status | Notes |
| --- | --- | --- |
| Clinical encounter lifecycle | PASS | `POST/GET /api/encounters`, `GET /api/encounters/:id`, `PATCH /api/encounters/:id/status` (`IN_PROGRESS → COMPLETED/CANCELLED`), status history |
| Structured clinical assessment | PASS | Append-only `ClinicalAssessmentRevision` versions with six generic free-text sections; no built-in diagnosis, instruments, or protocols |
| Rehabilitation progress | PASS | Append-only `ClinicalProgressRevision` versions per encounter (`sessionSummary`, `followUp?`), corrections add a new version and never overwrite history |
| Customer progress visibility | PASS | Default-deny; CUSTOMER sees only an explicitly released progress version via `GET /api/encounters/me/progress` |
| RBAC / object authorization | PASS | Explicit `@Roles` + `AccessPolicy` on every endpoint; responsible-therapist ownership checked against both encounter and booking; 6-role matrix verified in E2E |
| Clinical audit & redaction | PASS | Transactional audit for create/list/read/update/close/release/denial; recursive metadata key redaction for clinical and PII fields |
| Web back-office (ADMIN/SUPERADMIN) | PASS (build + typecheck only) | Minimal operational encounter metadata tab; no raw clinical content and no clinical detail endpoint call |
| Mobile (CUSTOMER/FISIOTERAPIS) | PASS (typecheck only) | FISIOTERAPIS encounter + documentation screens; CUSTOMER released-progress screen; tokens in memory only |
| Browser/emulator runtime E2E | NOT IMPLEMENTED | No Playwright/Detox run; frontends verified by typecheck/build and contract reading |
| Production hardening/ops | BLOCKED | See section 8 |

## 2. API endpoints

Base path `/api`. All endpoints require a valid Bearer session. 403 responses follow the existing
`AccessPolicy`/`RolesGuard` pattern: an `ACCESS_DENIED` audit record is written before returning
`{ "message": "Akses ditolak" }`.

### Encounter lifecycle & documentation

| Method | Path | Caller | Body | Success | Errors |
| --- | --- | --- | --- | --- | --- |
| POST | `/encounters` | FISIOTERAPIS responsible for the booking | `{bookingId}` | 201 operational encounter | 400 bad UUID, 403 not responsible/role, 404 booking missing, 409 booking status not eligible (`IN_PROGRESS`/`COMPLETED` only) or encounter already exists |
| GET | `/encounters` | FISIOTERAPIS (own only), ADMIN/SUPERADMIN (operational only) | — | 200 list, createdAt desc, max 100; therapist rows add `latestAssessmentVersion`/`latestProgressVersion` | 403 |
| GET | `/encounters/:id` | responsible FISIOTERAPIS; ADMIN/SUPERADMIN (operational only) | UUID path | 200; therapist gets operational + `statusReason`, `assessments[]`, `progressNotes[]`, `statusHistory[]`; ADMIN/SUPERADMIN get operational fields only | 400, 403, 404 |
| POST | `/encounters/:id/assessments` | responsible FISIOTERAPIS | optional `chiefComplaint`, `relevantHistory`, `examinationFindings`, `rehabilitationGoals`, `planAndInterventions`, `outcomeEvaluation` (each ≤4000), optional `changeReason` (≤500); at least one section non-blank | 201 new revision (version = latest + 1) | 400, 403 (`ENCOUNTER_CANCELLED`, `NOT_RESPONSIBLE_THERAPIST`, `ROLE_NOT_ALLOWED`), 404 |
| POST | `/encounters/:id/progress` | responsible FISIOTERAPIS | `{sessionSummary (required, ≤4000), followUp? (≤4000), changeReason? (≤500)}` | 201 new progress revision (version = latest + 1) | 400, 403, 404 |
| PATCH | `/encounters/:id/status` | responsible FISIOTERAPIS | `{status: 'COMPLETED' \| 'CANCELLED', reason? (≤500)}` | 200 operational encounter | 400 bad enum, 403 invalid status/transition/ownership, 404 |
| POST | `/encounters/:id/release` | responsible FISIOTERAPIS | — | 200 `{id, releasedToCustomerAt, releasedProgressVersion}` | 403, 404, 409 encounter not `COMPLETED` or no progress note exists |
| GET | `/encounters/me/progress` | CUSTOMER (own) | — | 200 array of released progress snapshots (see below) | 403 for every other role |

Operational encounter shape (returned to ADMIN/SUPERADMIN and embedded in therapist responses):

```json
{
  "id": "…",
  "bookingId": "…",
  "customerId": "…",
  "therapistId": "…",
  "status": "IN_PROGRESS | COMPLETED | CANCELLED",
  "createdAt": "…",
  "updatedAt": "…",
  "completedAt": null,
  "cancelledAt": null,
  "releasedToCustomerAt": null,
  "releasedProgressVersion": null,
  "booking": { "id": "…", "status": "…", "scheduledAt": "…", "serviceNameSnapshot": "…" }
}
```

The operational shape never contains `statusReason`, assessment sections, progress summaries, or status
history. `ADMIN` and `SUPERADMIN` receive only this operational shape; they do not automatically receive
raw clinical content.

### Revision history and corrections

- Assessments and progress notes are **append-only revision tables** (`ClinicalAssessmentRevision`,
  `ClinicalProgressRevision`). Every create/update inserts a new row with `version = latest + 1`
  inside a transaction that locks the encounter row (`SELECT … FOR UPDATE`), so concurrent writes
  serialize and `UNIQUE(encounterId, version)` blocks duplicates.
- There is no update or delete endpoint for revisions; prior versions remain retrievable in the
  encounter detail (`assessments[]` and `progressNotes[]` ascending by version), each with
  `createdById`, `createdAt`, and optional `changeReason` for corrections/addenda.
- Closing an encounter appends an `EncounterStatusHistory` row (`fromStatus`, `toStatus`,
  `changedById`, `reason?`). `IN_PROGRESS → COMPLETED` sets `completedAt`; `IN_PROGRESS → CANCELLED`
  sets `cancelledAt`. A closed encounter cannot be reopened; further transitions return 403
  (`INVALID_ENCOUNTER_STATUS` / `INVALID_ENCOUNTER_TRANSITION`).
- After `COMPLETED`, the responsible therapist may still append corrective assessment/progress
  revisions (addenda), and may re-release the newest progress version to the patient. After
  `CANCELLED`, clinical content writes are denied (`ENCOUNTER_CANCELLED`).

### Customer progress release

- Encounter creation never exposes clinical content to the CUSTOMER. `GET /encounters/me/progress`
  returns an empty list until the responsible therapist explicitly calls `POST /encounters/:id/release`
  on a `COMPLETED` encounter that has at least one progress revision.
- Release stores `releasedToCustomerAt`, `releasedById`, and `releasedProgressVersion` (the latest
  progress version at release time). The customer response contains only the exact released version's
  `version`, `sessionSummary`, `followUp`, and `createdAt`, plus booking schedule/service snapshot.
  Assessment sections, author ids, change reasons, and later unreleased revisions are never returned.
- A newer progress revision does not change what the customer sees until the therapist releases
  again (which updates `releasedProgressVersion`). The previously released content remains
  immutable in history.

### Audit events

All clinical audit records are written in the same transaction as the state change:
`CLINICAL_ENCOUNTER_CREATED` (`bookingId`, `status`), `CLINICAL_ENCOUNTER_LISTED` (`scope`, `count`),
`CLINICAL_ENCOUNTER_READ` (`scope`), `CLINICAL_ENCOUNTER_CLOSED` (`fromStatus`, `toStatus`,
`hasReason`), `CLINICAL_ASSESSMENT_CREATED` / `CLINICAL_ASSESSMENT_REVISED` (`encounterId`, `version`,
`fieldCount`, `hasReason`), `CLINICAL_PROGRESS_CREATED` / `CLINICAL_PROGRESS_REVISED` (`encounterId`,
`version`, `hasPlan`, `hasReason`), `CLINICAL_PROGRESS_RELEASED` (`releasedVersion`),
`CLINICAL_PROGRESS_READ` (`scope`, `count`). Denials write `ACCESS_DENIED` with reasons
`ROLE_NOT_ALLOWED`, `NOT_ASSIGNED_THERAPIST`, `NOT_RESPONSIBLE_THERAPIST`, `ENCOUNTER_CANCELLED`,
`INVALID_ENCOUNTER_STATUS`, `INVALID_ENCOUNTER_TRANSITION`, or `ROLE_MISMATCH` from `RolesGuard`.

`AuditService` metadata redaction was extended with clinical/PII key patterns (`assessment`,
`complaint`, `history`, `findings`, `goals`, `interventions`, `outcome`, `progress`, `summary`,
`session`, `response`, `followUp`, `diagnosis`, `clinical`, `address`, `notes`) in addition to the
existing credential/secret patterns. Clinical free-text values are never placed in audit metadata.

## 3. RBAC matrix (6 roles)

| Capability | CUSTOMER | FISIOTERAPIS | ADMIN | FAT | MANAGEMENT | SUPERADMIN |
| --- | --- | --- | --- | --- | --- | --- |
| Create encounter from booking | ✗ 403 | ✓ own responsible booking only | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |
| List encounters | ✗ 403 | ✓ own only | ✓ operational only | ✗ 403 | ✗ 403 | ✓ operational only |
| View encounter detail | ✗ 403 | ✓ responsible only (clinical) | ✓ operational only | ✗ 403 | ✗ 403 | ✓ operational only |
| Add assessment revision | ✗ 403 | ✓ responsible only | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |
| Add progress revision | ✗ 403 | ✓ responsible only | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |
| Close/cancel encounter | ✗ 403 | ✓ responsible only | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |
| Release progress to customer | ✗ 403 | ✓ responsible only | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |
| View own released progress | ✓ released snapshot only | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 | ✗ 403 |

Responsibility requires the actor to be a `FISIOTERAPIS` whose id equals both
`ClinicalEncounter.therapistId` and the linked `Booking.therapistId`. If a booking is reassigned or
cancelled, the prior therapist loses access — fail-closed until an encounter handover policy is
approved (see section 8).

## 4. Database changes (additive migration)

Migration `prisma/migrations/20261230150000_phase4_clinical_encounter/migration.sql` (applied only via
`prisma migrate deploy`; no `migrate reset`, `db push`, DROP or TRUNCATE):

- New enum `EncounterStatus` (`IN_PROGRESS`, `COMPLETED`, `CANCELLED`).
- `ClinicalEncounter` (existing placeholder table): `assessment`/`intervention` made nullable (legacy
  columns retained for backward compatibility; new structured content lives in revision tables);
  added `customerId?`/`therapistId?` (FK `User`, `ON DELETE RESTRICT`), `status` default
  `IN_PROGRESS`, `statusReason?`, `completedAt?`, `cancelledAt?`, `releasedToCustomerAt?`,
  `releasedById?` (FK `User`, `ON DELETE SET NULL`), `releasedProgressVersion?`, `updatedAt`;
  indexes `(customerId, status)`, `(therapistId, status)`.
- `EncounterStatusHistory`: `id`, `encounterId` (Cascade), `fromStatus?`, `toStatus`, `changedById?`
  (SetNull), `reason?`, `createdAt`; index `(encounterId, createdAt)`.
- `ClinicalAssessmentRevision`: `id`, `encounterId` (Cascade), `version`, six nullable text sections,
  `changeReason?`, `createdById?` (Restrict), `createdAt`; `UNIQUE(encounterId, version)`, index
  `(encounterId, createdAt)`.
- `ClinicalProgressRevision`: `id`, `encounterId` (Cascade), `version`, `sessionSummary`,
  `followUp?`, `changeReason?`, `createdById?` (Restrict), `createdAt`;
  `UNIQUE(encounterId, version)`, index `(encounterId, createdAt)`.
- Backfill: existing encounters derive `customerId`/`therapistId` from the linked booking; `status`
  becomes `COMPLETED` when `signedAt` is set or the booking is `COMPLETED`, `CANCELLED` when the
  booking is `CANCELLED` (and unsigned), else `IN_PROGRESS`; `completedAt`/`cancelledAt` are set
  best-effort from `signedAt`/booking `updatedAt`; one initial status-history row per legacy encounter
  (`reason = 'MIGRATED_LEGACY_ENCOUNTER'`). No existing rows are deleted or overwritten.
- Seed (`prisma/seed.mjs`): synthetic encounter now carries `customerId`, `therapistId`, `status =
  COMPLETED`, and `completedAt`. All seed data remains synthetic and non-clinical.

Verified on local isolated PostgreSQL (`127.0.0.1:55432`, DB `ksbone_phase3_test`):
`prisma migrate deploy` applied all 5 migrations, `prisma migrate status` reported up to date, and
`prisma migrate diff` reported no difference between schema and database.

## 5. Web back-office (ADMIN / SUPERADMIN)

- New read-only **Klinik** tab in the workspace (`apps/web/app/components/clinical-tab.tsx`, wired in
  `workspace.tsx` with `EncounterStatus`/`EncounterOperational` types and `ENCOUNTER_STATUS_LABELS`)
  listing operational encounter metadata only: encounter short/full id, booking status/schedule/service
  snapshot, encounter status badge (Berlangsung/Selesai/Dibatalkan), short therapist/customer ids,
  released progress version, lifecycle timestamps, refresh/loading/error/empty states, and an explicit
  privacy note that clinical documentation content is not shown in the back-office. No detail view,
  no `/encounters/:id` call and no assessment/progress content fetch.
- Existing workspace role guard remains UX-only; the API denies all clinical reads/writes to
  FAT/MANAGEMENT and returns no clinical content to ADMIN/SUPERADMIN. Tokens remain in React memory.
- Validation: `pnpm --filter @ksbone/web typecheck` and `pnpm --filter @ksbone/web build` PASS.

## 6. Mobile (CUSTOMER / FISIOTERAPIS)

- FISIOTERAPIS: encounter list (`/encounters`, status badge, service/schedule, latest assessment and
  progress versions), **Buat Encounter** action on assigned booking detail when booking is
  `IN_PROGRESS`/`COMPLETED` (409/403 errors surfaced via Alert/Notice), encounter detail
  (`/encounters/:id`) with status/timestamps/statusReason, latest assessment and progress, full
  revision history (all versions) and status history, assessment form (six generic free-text sections
  + optional change reason, at least one clinical field required, prefilled only from the previous
  revision — no automatic clinical content), progress form (`sessionSummary` required, `followUp?`,
  change reason), complete/cancel actions with confirmation while `IN_PROGRESS`, and
  Bagikan/Bagikan Ulang progress action when `COMPLETED`. Write forms remain available for addenda
  after completion and are hidden when `CANCELLED`.
- CUSTOMER: released-progress screen (`/progress`, `GET /encounters/me/progress`) showing service
  snapshot, schedule/completion/release times, released version, `sessionSummary`, and `followUp`;
  empty state explains progress appears after therapist release. No other clinical data is fetched.
- Route gate in `app/_layout.tsx` registers `encounters/*` and `progress` routes and restricts
  `encounters` to FISIOTERAPIS and `progress` to CUSTOMER (UX only; server enforces). Home and
  booking-list entry cards are role-gated. Tokens remain memory-only.
- Validation: `pnpm --filter @ksbone/mobile typecheck` PASS. No emulator/device runtime test.

## 7. Automated tests

- `apps/api/test/clinical-unit.test.mjs`: 4 unit tests covering encounter create policy
  (role/assignment denials + audit records), responsible-therapist ownership and content/status write
  rules (`ENCOUNTER_CANCELLED`, `INVALID_ENCOUNTER_STATUS/TRANSITION`), ADMIN/SUPERADMIN-only
  operational read and CUSTOMER-only progress read, and `AuditService` recursive redaction of
  clinical/PII keys while preserving safe operational fields.
- `apps/api/test/clinical-e2e.test.mjs`: 9 E2E tests against isolated local PostgreSQL covering:
  create from `IN_PROGRESS`/`COMPLETED` booking, duplicate + concurrent conflict (1×201 + 1×409,
  1 row), eligibility/assignment failures (403/404/409), 6-role isolation (CUSTOMER, responsible and
  non-responsible FISIOTERAPIS, ADMIN, SUPERADMIN, FAT, MANAGEMENT) with admin operational-only
  payload assertions, lifecycle transitions and post-cancel/post-complete write rules, assessment/
  progress revision history and validation, customer progress release boundaries + snapshot
  immutability (re-release), audit presence + clinical-content/PII redaction, parallel progress/
  assessment writes yielding distinct versions, and transaction rollback when audit insertion fails
  for encounter create, progress create, encounter close, and assessment create.
- Full API suite result on local Node v24.19.0: **87 tests, 87 pass, 0 fail, 0 cancelled,
  0 skipped** (74 Phase 1–3 regression tests + 4 Phase 4 unit + 9 Phase 4 E2E). CI runs Node 22 +
  PostgreSQL 17.
- Other validation: `pnpm install --frozen-lockfile`, root `pnpm typecheck` (api/web/mobile),
  `pnpm --filter @ksbone/api build`, `pnpm --filter @ksbone/web build`, `pnpm --filter @ksbone/mobile
  typecheck`, `prisma migrate deploy` + `prisma migrate status` on isolated test DB, and
  `git diff --check` all PASS.

## 8. Known limitations / risks

- Encounter handover policy is not defined: because responsibility requires both encounter and booking
  `therapistId` to match the actor, reassigning or cancelling the booking revokes therapist access to
  the existing encounter (fail-closed). No ADMIN/SUPERADMIN path exists to view or transfer clinical
  content; a stakeholder-approved handover or break-glass process is required.
- ADMIN/SUPERADMIN operational list/detail is capped at 100 rows with no pagination, and operational
  reads are audited (`CLINICAL_ENCOUNTER_LISTED`/`CLINICAL_ENCOUNTER_READ`) without exposing clinical
  content.
- Encounter lifecycle is independent from `Booking.status`: completing an encounter does not
  automatically complete the booking (and vice versa); staff/therapist complete each explicitly.
- Revision rows are append-only at the application layer only; no database trigger prevents an
  out-of-band UPDATE/DELETE by a DB role with write access. DB-level immutability/retention controls
  remain to be designed.
- Legacy placeholder columns (`assessment`, `intervention`, `response`, `followUp`, `signedAt`) remain
  on `ClinicalEncounter` for backward compatibility and are not exposed by the Phase 4 API.
- Concurrency tests run against a single API instance and single local PostgreSQL; distributed
  locking/load behavior was not tested.
- Frontends were verified by typecheck/build only, not browser/emulator E2E against a running API.
- No clinical decision support, auto-diagnosis, scoring instruments, or therapy protocols are
  implemented; sections are free text awaiting approved clinical templates.

## 9. Open stakeholder decisions (BLOCKED — not invented)

In addition to the still-open Phase 1–3 decisions (official catalog/tariffs, credentialing SOP,
service-area/travel, compensation, commercial cancel/reschedule/refund policy, OTP/MFA/recovery,
distributed rate limiting/lockout, cookie/CSRF strategy, break-glass access, FAT payment-reference and
MANAGEMENT aggregate views, UU PDP retention/deletion, third-party integrations, hosting/backup):

- Approved clinical assessment templates/field definitions and any coded instruments or scales.
- Which specific progress information may be shared with CUSTOMER and the approval/consent workflow
  for releasing it (current implementation requires an explicit therapist release action).
- Clinical correction/addendum policy (who may correct, whether signed/closed notes require an
  addendum reason, whether corrections need review) — current implementation allows the responsible
  therapist to append revisions after completion with an optional `changeReason`.
- Policy for ADMIN/SUPERADMIN clinical access (current default: operational metadata only, no
  clinical content), encounter handover on booking reassignment, and break-glass procedure.
- Retention, legal hold, and deletion policy for clinical revisions and audit records under UU PDP.

## 10. Remaining work (NOT IMPLEMENTED in Phase 4)

- Approved assessment templates/instruments and templated clinical documentation.
- Signed/locked note workflow, co-signature/review, and DB-enforced immutability.
- Encounter handover, break-glass clinical access with notification, and ADMIN clinical policy.
- Pagination/search for encounters and clinical audit reporting.
- Payment/refund flows, FAT/MANAGEMENT views, distributed rate limiting, production deployment.
