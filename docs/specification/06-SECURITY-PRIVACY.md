# Security and Privacy Requirements

## Minimum controls before production
- Argon2id password hashing; MFA/OTP for privileged roles.
- Short-lived access tokens and rotating, revocable refresh tokens.
- Persisted sessions, logout revocation and device/session management.
- Rate limiting, account lockout/abuse detection and safe account recovery.
- Server-side RBAC plus object-level authorization on every resource.
- TLS in transit, encryption at rest and managed secrets.
- Private object storage, expiring signed URLs and malware scanning.
- Structured logs with secrets and health data redacted.
- Append-only audit events with restricted write access and retention controls.
- Tested backup, point-in-time recovery and documented restore drills.
- Dependency scanning, SAST, DAST, penetration testing and incident response plan.

## Sensitive data handling
Collect only data needed for care and operations. Define lawful basis, consent wording, purpose, retention and deletion rules with Indonesian legal/privacy counsel. Access to clinical data is limited by role, assignment and treatment relationship. No credentials, access tokens, patient names, clinical notes or personal identifiers in logs or analytics events.

## Clinical safety
Clinical templates, screening questions, red flags, contraindications and escalation pathways require approval by the clinical lead. The platform does not diagnose or prescribe autonomously. Emergency instructions must direct users to local emergency services/clinical escalation approved by management.
