# Architecture Decisions — KSBONE Home

## ADR-001: Mobile + Web Back-office
- Customer and Physiotherapist: React Native + Expo mobile application.
- Admin, FAT, Management and Superadmin: Next.js web back-office.
- NestJS API is the single business API for both clients.

## ADR-002: Product and data separation
KSBONE Home is a separate product and data domain from Senzu Home. No shared patient tables, credentials, payment records, or clinical records.

## ADR-003: Roles
- CUSTOMER
- FISIOTERAPIS
- ADMIN
- FAT
- MANAGEMENT
- SUPERADMIN

Role constants in this repository are descriptive only. Server-side authorization guards and object-level access checks must be implemented before any protected workflow is exposed.

## ADR-004: Clinical privacy
FAT and Management do not receive access to clinical notes, diagnoses, assessments or detailed patient records by default. Finance receives only the minimum billing references and amounts required for reconciliation.

## ADR-005: Integrations
Payment gateway, OTP, WhatsApp, Maps/GPS and Accurate Online remain provider adapters. Credentials must be stored in deployment secret management, never committed.

## ADR-006: Clinical governance
Assessment templates, contraindications, exercise prescriptions, escalation and referral rules must be approved by the clinical lead. Software must not autonomously diagnose or determine treatment dosage.

## ADR-007: Phase 3 booking snapshots, idempotency and assignment history
- Bookings persist immutable snapshots of service name, duration, description and price at creation; later catalog edits do not rewrite booking history.
- `POST /bookings` accepts an optional `Idempotency-Key` scoped per customer (`UNIQUE(customerId, idempotencyKey)`); identical replay returns the original booking, a different payload returns 409. Customer-row locking serializes overlapping/concurrent creates.
- Therapist assignment is a history table (`Assignment`) rather than a single mutable column; at most one active assignment per booking is enforced by a partial unique index. Reassignment requires a reason and ends the prior row instead of deleting it.
- Assignments validate the therapist role/status again after acquiring the therapist row lock; role/status changes lock the target user and are rejected while active assignments exist, preventing concurrent role changes from invalidating an active assignment.
- Legacy `Booking.therapistId` rows are backfilled into `Assignment` with `assignedById = NULL` and approximate timestamps because the legacy schema did not record the assigning actor; no historical identity is fabricated. Legacy rows are not treated as proof of the original authorizer.
- Status changes are server-validated against an explicit transition map and recorded in `BookingStatusHistory`; catalog, booking, assignment and audit writes for an action share one database transaction. Completion and cancellation end the active assignment row.
- Service catalog records hold operational fields only and must not contain clinical claims, diagnoses or automated protocols.

## ADR-008: Phase 4 clinical encounters, versioned documentation and default-deny visibility
- A clinical encounter belongs to one booking (`UNIQUE(bookingId)`) and records the responsible `therapistId` and `customerId`; only the assigned `FISIOTERAPIS` on a booking in `IN_PROGRESS` or `COMPLETED` may create it. Encounter lifecycle is its own state machine (`IN_PROGRESS → COMPLETED | CANCELLED`) with an append-only `EncounterStatusHistory`; booking status is not mutated implicitly by encounter transitions.
- Assessment and progress documentation are append-only revision tables (`ClinicalAssessmentRevision`, `ClinicalProgressRevision`), each with `UNIQUE(encounterId, version)`. Corrections/addenda insert a new version with an optional `changeReason`; no update/delete path exists for revisions, and encounter detail exposes the full version history. Assessment sections are generic free-text fields only; no diagnoses, instruments, scales, or therapy protocols are built in (ADR-006).
- Clinical access is default-deny. `CUSTOMER` never receives encounter/assessment/progress content directly; `GET /encounters/me/progress` returns only the exact progress version explicitly released by the responsible therapist after completion (`releasedProgressVersion` snapshot; later revisions require re-release). `ADMIN`/`SUPERADMIN` receive operational metadata only (no clinical content); `FAT`/`MANAGEMENT` are denied. Responsibility requires both `ClinicalEncounter.therapistId` and `Booking.therapistId` to equal the actor; reassignment/cancellation therefore revokes access fail-closed until an approved handover/break-glass policy exists.
- Encounter/revision/status writes run in transactions that lock the booking or encounter row (`SELECT … FOR UPDATE`), serialize version assignment, and commit the audit record in the same transaction. Audit metadata carries only operational fields/booleans; `AuditService` recursively strips clinical and PII keys (`assessment`, `complaint`, `history`, `findings`, `goals`, `interventions`, `outcome`, `progress`, `summary`, `session`, `response`, `followUp`, `diagnosis`, `clinical`, `address`, `notes`) as well as credentials.
- Legacy placeholder columns on `ClinicalEncounter` (`assessment`, `intervention`, `response`, `followUp`, `signedAt`) are retained for backward compatibility, are nullable in the new migration, and are not exposed by the Phase 4 API. Existing rows are backfilled with derived owner/status and an initial status-history row (`MIGRATED_LEGACY_ENCOUNTER`).


## ADR-009: Phase 5 payment & financial workflow (manual-first, gateway-ready)

- **Status:** Accepted (Phase 5 implementation; provider/business decisions BLOCKED)
- **Context:** Booking/service snapshots exist (Phase 3) but payment verification/refund/reporting were not implemented. Real gateway/provider, pricing, and approval matrix are not decided.
- **Decision:**
  - Keep payment domain additive. `Payment` is 1:1 with Booking (unique bookingId) and stores amount/currency snapshots; lifecycle extended with VERIFIED/REJECTED/CANCELLED/PARTIALLY_REFUNDED while retaining legacy PAID.
  - Manual submission is the active path: CUSTOMER submits reference/proof to configured active method; FAT verifies/rejects. Server snapshots amount; client cannot set amount/status/ownership.
  - Refund is a separate auditable workflow (REQUESTED→APPROVED→PROCESSING→COMPLETED/REJECTED) with configured approver roles and self-approval denial; fail-closed when policy unconfigured.
  - Booking cancellation and payment state are coordinated in DB transactions; verified payments require full refund before cancellation.
  - Gateway is abstracted behind `PaymentGatewayAdapter`; default adapter is disabled (503). No credentials/webhook/public callback trusted.
  - Reporting is aggregate-only for MANAGEMENT/FAT; no clinical data exposure.
- **Consequences:** Supports auditable manual ops now; provider activation requires new adapter + secrets + webhook verification + stakeholder decisions. Not production-ready.
- **BLOCKED:** tariff/pricing, approved methods, provider, payment expiry, cancellation/reschedule fees, refund SLA/eligibility/approval matrix, proof format/retention, detailed report access.
