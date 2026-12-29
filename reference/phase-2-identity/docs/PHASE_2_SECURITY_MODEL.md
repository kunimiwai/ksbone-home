# Phase 2 — Identity and access model

## Roles
- CUSTOMER: own account, own bookings/payments, own permitted clinical summaries.
- FISIOTERAPIS: assigned operational work and permitted clinical documentation.
- ADMIN: customer/booking operations; clinical access only when required by SOP.
- FAT: payment, invoice, refund and reconciliation domain; no clinical notes.
- MANAGEMENT: aggregate business indicators; no patient-level clinical records.
- SUPERADMIN: technical administration; privileged access must be explicit and audited.

## Security decisions
- Passwords use Argon2id.
- Access JWT lifetime is 15 minutes.
- Every access token is backed by a persisted, revocable database session.
- JWT claims are validated for issuer and audience.
- API endpoints must combine authentication with role/domain authorization.
- No public endpoint may assign ADMIN, FAT, MANAGEMENT, FISIOTERAPIS or SUPERADMIN.
- Clinical notes and finance records must remain separate resources and APIs.
- Audit metadata must never contain passwords, tokens, payment credentials or clinical note bodies.

## Known gaps before production
Refresh-token rotation, MFA/OTP, login throttling, account recovery, credential
review workflow, object-level ownership checks, audit tamper-resistance,
field-level encryption, retention/deletion policy, backup restore drills,
and security testing are not yet implemented.
