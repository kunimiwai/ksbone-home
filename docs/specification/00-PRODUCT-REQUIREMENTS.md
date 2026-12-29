# KSBONE Home — Product Requirements

**Status:** Draft for management, clinical and legal approval  
**Product:** Home-visit physiotherapy and rehabilitation platform  
**Initial market assumption:** Palembang, Indonesia

## 1. Product objective
Coordinate safe, traceable home-visit physiotherapy from customer discovery and booking through therapist assignment, service delivery, payment, follow-up and operational reporting.

The product supports professional physiotherapy and rehabilitation. It is not positioned as massage, spa or general relaxation.

## 2. User groups
- CUSTOMER: discover services, submit booking requests, manage profile/consent, view appointment and payment status, receive follow-up instructions.
- FISIOTERAPIS: manage availability, view assigned visits, perform approved assessment/documentation, record session completion and follow-up.
- ADMIN: customer support, booking coordination, therapist allocation and service operations.
- FAT: invoice, payment verification, refund and financial reconciliation.
- MANAGEMENT: aggregate service, quality and financial indicators; no routine access to identifiable clinical notes.
- SUPERADMIN: technical configuration and privileged administration; sensitive access must be explicit and audited.

## 3. Core product capabilities
1. Identity, authentication, account status and consent.
2. Service catalogue and service-area eligibility.
3. Customer booking request and scheduling.
4. Therapist availability and assignment.
5. Pre-visit intake and safety screening.
6. Clinical assessment and treatment documentation by authorized clinicians.
7. Session completion, follow-up and incident/escalation workflow.
8. Invoice, payment status, refund and reconciliation.
9. Notifications and customer support.
10. Audit trail, role-aware reporting and administration.

## 4. Non-goals for initial release
- Autonomous diagnosis or clinical decision-making.
- Automatic determination of patient recovery, discharge or treatment dosage.
- Unreviewed AI-generated clinical recommendations.
- Public marketplace of unverified therapists.
- Cross-product sharing of patient data with unrelated products.

## 5. Acceptance principles
- Every booking has an accountable status and change history.
- Only an assigned/authorized physiotherapist can create clinical session records.
- Finance users cannot read clinical notes.
- Management reporting uses minimum necessary aggregated data.
- Every privileged access and material state change is auditable.
- No real patient data before security, clinical, legal and operational sign-off.
