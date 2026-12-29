# Phase 2 — Identity Foundation (Reference Snapshot)

This is a preserved reference snapshot from the supplied Phase 2 package. It is intentionally kept outside the active `apps/api` workspace because its API entrypoint, package manifest, Prisma version, and service wiring overlap with the active foundation scaffold.

Do not copy these files over the active API wholesale. Review and integrate individual modules only after reconciling dependencies, Prisma version, JWT/session design, guards, and tests.

Known limitations from source review:
- `AuthSession.tokenHash` stores the token ID rather than a cryptographic hash.
- The domain guard is not globally applied or attached to controllers in this snapshot.
- No tests, refresh-token rotation, MFA/OTP, login throttling, recovery flow, or object-level authorization are included.
- This snapshot is not production-ready and must not process real patient data.
