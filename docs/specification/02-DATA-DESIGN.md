# Data Design — Logical Model

## Core entities
- User, AuthSession, RoleGrant, AuditEvent
- CustomerProfile, PhysiotherapistProfile, CredentialVerification
- PatientConsent, EmergencyContact, ServiceAddress
- ServiceCategory, ServiceOffering, PriceVersion, ServiceArea
- TherapistAvailability, Booking, BookingStatusHistory, Assignment
- ClinicalEncounter, ClinicalAssessment, TreatmentPlan, SessionNote, OutcomeMeasure, Attachment
- Invoice, Payment, Refund, ReconciliationBatch
- Notification, SupportTicket, IncidentReport

## Data rules
- Use UUID primary keys and UTC timestamps.
- Store money as integer minor units (IDR whole rupiah where applicable) plus currency code; never use floating-point arithmetic.
- Version price and service terms; booking retains the price snapshot accepted by the customer.
- Clinical records are append-oriented with correction/addendum history; do not silently overwrite signed notes.
- Store consent version, acceptance timestamp, actor and revocation history.
- Every patient-facing record must have an ownership/tenant boundary and explicit access policy.
- Use foreign keys, unique constraints and check constraints for critical invariants.

## Privacy boundaries
FAT views must not expose diagnosis, assessment, treatment plan or session-note content. Management reports must aggregate and suppress small groups where re-identification risk exists. Attachments are private by default, malware-scanned and accessed through expiring signed URLs.

## Migration discipline
Use versioned Prisma migrations, review generated SQL, apply only to isolated development/staging databases during validation, and never run destructive reset/push operations against production.
