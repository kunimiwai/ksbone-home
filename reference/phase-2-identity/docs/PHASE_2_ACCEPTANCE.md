# Phase 2 acceptance checklist

- [ ] PostgreSQL schema migrates on an isolated development database.
- [ ] Prisma client generates successfully.
- [ ] Login rejects unknown, disabled, pending and incorrect-password accounts.
- [ ] Login creates a persisted session and audit event.
- [ ] Logout revokes the persisted session; subsequent use is rejected.
- [ ] JWT expiry, issuer and audience are enforced.
- [ ] Role guard rejects unauthorized roles.
- [ ] Domain guard denies FAT access to clinical domain.
- [ ] Domain guard denies MANAGEMENT access to patient-level clinical data.
- [ ] Customer object ownership is enforced in every patient/booking/payment query.
- [ ] No secrets or patient data are written to logs.
- [ ] Automated unit and integration tests pass.
