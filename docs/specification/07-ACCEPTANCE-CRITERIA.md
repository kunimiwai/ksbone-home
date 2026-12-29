# Release Acceptance Criteria

## Engineering
- [ ] Clean install succeeds from lockfile on supported Node/pnpm versions.
- [ ] API, web and mobile build in CI.
- [ ] Typecheck and lint pass with no ignored errors.
- [ ] Database migrations apply on isolated test database.
- [ ] Unit, integration and E2E tests cover critical workflows.
- [ ] Dependency and secret scans pass.

## Identity and access
- [ ] Login, logout, refresh rotation and account recovery tested.
- [ ] Disabled/suspended accounts cannot authenticate.
- [ ] Role and object-level authorization tests cover every sensitive resource.
- [ ] Privileged actions create audit events.

## Clinical and operations
- [ ] Customer booking, assignment, reschedule and cancellation pass E2E.
- [ ] Only verified/eligible therapists can accept assignments.
- [ ] Clinical notes are signed and corrected by addendum.
- [ ] Emergency/escalation SOP is approved and represented in workflows.
- [ ] Consent capture, revocation and record retention are verified.

## Finance
- [ ] Payment webhook signature and idempotency tests pass.
- [ ] Refund authorization and reconciliation tests pass.
- [ ] Finance roles cannot access clinical record content.

## Release governance
- [ ] Clinical lead approval.
- [ ] Privacy/legal approval.
- [ ] Operations and finance UAT sign-off.
- [ ] Backup restore drill and incident-response exercise pass.
- [ ] Staging soak test and production rollback plan approved.
