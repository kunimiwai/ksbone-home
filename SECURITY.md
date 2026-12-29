# Security Policy

## Scope
KSBONE Home may process identity, contact, appointment, payment, and sensitive clinical information. The repository is not approved for real patient data or production use until security, privacy, clinical governance, and operational acceptance are completed.

## Reporting a vulnerability
Do not publish exploitable details in a public issue. Contact the repository maintainers privately through GitHub's repository security reporting feature when available. Include affected commit or component, impact, reproduction steps, and suggested mitigation. Do not include real patient data, credentials, access tokens, or production records.

## Security requirements for contributors
- Never commit secrets, private keys, credentials, database dumps, or patient data.
- Use least-privilege access and validate authorization on the server for every protected resource.
- Do not expose clinical records through logs, analytics, error messages, or client-side state without an approved design.
- Record security-relevant events without logging passwords, tokens, or unnecessary sensitive payloads.
- Review dependency alerts and security-sensitive changes before merging.
- Keep local/test data synthetic.

## Current limitations
A security policy is not a security audit. Authentication, session lifecycle, object-level authorization, rate limiting, encryption, retention, backups, incident response, and clinical privacy controls still require implementation and verification before any real-world pilot.
