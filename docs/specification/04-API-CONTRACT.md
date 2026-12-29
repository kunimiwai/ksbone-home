# API Contract — Initial Resource Map

Base path: `/api/v1` (the current health scaffold uses `/api`; versioned routing is a planned change).

## Identity
- POST /auth/register
- POST /auth/login
- POST /auth/refresh
- POST /auth/logout
- GET /auth/me
- POST /auth/otp/request and /auth/otp/verify

## Catalogue and booking
- GET /services
- GET /service-areas/eligibility
- POST /bookings
- GET /bookings
- GET /bookings/:bookingId
- POST /bookings/:bookingId/cancel
- POST /bookings/:bookingId/reschedule

## Therapist operations
- GET /therapist/availability
- PUT /therapist/availability
- GET /therapist/assignments
- POST /assignments/:assignmentId/accept
- POST /encounters/:encounterId/assessment
- POST /encounters/:encounterId/notes
- POST /encounters/:encounterId/complete

## Finance and back-office
- GET /invoices
- POST /payments/checkout
- POST /payments/webhook/:provider
- POST /refunds
- GET /reports/operations
- GET /reports/finance

## API standards
Use DTO validation, explicit response schemas, cursor pagination for collections, consistent error envelopes, correlation IDs, rate limits and idempotency keys for payment/booking writes. Never trust client-supplied price, role, payment status or therapist assignment. Webhook signatures must be verified and callbacks must be idempotent.
