# Key Workflows

## Booking
1. Customer selects service and address.
2. API checks service-area eligibility and availability.
3. Customer submits request and accepts displayed price/terms.
4. Booking is created in REQUESTED state with immutable price snapshot.
5. Admin coordinates assignment or automatic rules propose an eligible therapist.
6. Customer receives confirmation and payment instructions.

## Assignment
1. Admin assigns a credential-verified therapist with matching service area and availability.
2. Therapist accepts or declines within configured response window.
3. Accepted assignment is recorded with actor, timestamp and history.
4. Reassignment requires reason and preserves previous assignment history.

## Clinical encounter
1. Therapist verifies patient identity and consent at visit.
2. Therapist performs screening and assessment within professional scope.
3. Contraindication, red flag or emergency follows clinical escalation SOP; software must not delay emergency care.
4. Therapist records intervention, response, advice and follow-up plan.
5. Note is signed; corrections are appended as addenda.

## Payment
1. API creates checkout session with server-calculated amount.
2. Provider webhook signature and event identity are verified.
3. Payment state transitions once; duplicate callbacks are idempotent.
4. Refund requires policy eligibility and authorized finance actor.
5. Reconciliation compares provider settlement with internal ledger.

## Cancellation and rescheduling
Policy windows, fees and exception handling must be approved by management and disclosed before confirmation. All transitions require valid state checks and an audit event.
