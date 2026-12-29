# Operating Model and Pricing Assumptions

**Status:** Planning assumptions only; not approved commercial terms.

## Operating model
- Customer requests a home visit for a selected service and location.
- Operations checks service coverage, appointment capacity and therapist eligibility.
- Only therapists with verified professional credentials and approved scope may be assigned.
- The service record captures actual delivery and any operational exceptions.
- Finance issues invoices and reconciles payment independently from clinical documentation.

## Pricing model to be approved
Price should be calculated server-side from a versioned tariff, service duration/type, service area/travel policy and approved add-ons. Customer must see total price and cancellation terms before confirmation.

Potential pricing components:
- Base professional service fee.
- Travel/area surcharge where applicable and transparently disclosed.
- Approved additional service/time fee.
- Discount or promotion with explicit eligibility and expiry.

No price amount in this document is a published tariff. Management and finance must approve rates, therapist compensation, tax treatment, refunds, cancellation fees and promotion rules before implementation.

## Financial controls
- Invoice amount is immutable after issue; corrections use credit/debit notes or controlled adjustment records.
- Payment provider callbacks must be signed, idempotent and reconciled.
- Refunds require reason, policy validation and appropriate finance approval.
- Finance reports expose no clinical notes or diagnosis.
