# Integrations and Open Decisions

## Candidate integrations (not contracted)
- OTP/SMS provider for phone verification.
- WhatsApp Business provider for approved transactional messaging.
- Maps/geocoding provider for service-area eligibility and navigation.
- Payment gateway for checkout, callbacks and refunds.
- Accounting system integration (e.g. Accurate Online) after finance process mapping.
- Private object storage for consent documents and clinical attachments.

Each provider requires cost review, data-processing review, credential management, sandbox testing, failure handling and a documented owner. Do not embed provider credentials in source code.

## Decisions requiring owners
| Decision | Owner | Status |
|---|---|---|
| Initial service catalogue and clinical scope | Clinical lead + Management | Open |
| Professional credential verification SOP | Clinical lead + Operations | Open |
| Service coverage and travel policy | Operations | Open |
| Published tariffs and therapist compensation | Management + FAT | Open |
| Cancellation, reschedule and refund rules | Management + FAT | Open |
| Consent text, privacy notice and retention | Legal/privacy owner | Open |
| Emergency escalation and incident SOP | Clinical lead | Open |
| Payment, OTP, WhatsApp and Maps vendors | Management + IT | Open |
| Hosting region, RPO/RTO and backup policy | IT + Management | Open |
| Pilot launch criteria and support ownership | Management | Open |
