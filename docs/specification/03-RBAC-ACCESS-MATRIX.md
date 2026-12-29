# RBAC and Access Matrix

Legend: **Own** = own record; **Assigned** = assigned work only; **Ops** = operational fields; **Aggregate** = de-identified/aggregated; **Privileged** = explicitly granted and audited; **—** = no default access.

| Domain | CUSTOMER | FISIOTERAPIS | ADMIN | FAT | MANAGEMENT | SUPERADMIN |
|---|---|---|---|---|---|---|
| Own identity/profile | Own | Own | Ops | — | — | Privileged |
| Customer booking | Own | Assigned | Ops | Payment ref only | Aggregate | Privileged |
| Therapist schedule | Own slots | Own | Ops | — | Aggregate | Privileged |
| Clinical assessment/notes | Own permitted summary | Assigned | Break-glass only | — | — | Break-glass only |
| Invoice/payment/refund | Own | — | Ops | Full finance | Aggregate | Privileged |
| Credential verification | — | Own status | Ops | — | Aggregate | Privileged |
| Operational reporting | Own status | Own workload | Ops | Finance only | Aggregate | Privileged |
| System configuration | — | — | Limited | — | — | Privileged |

## Enforcement requirements
- Enforce policy server-side on every request; hiding UI controls is not authorization.
- Combine role permission with object ownership, assignment, service area and record state.
- Default deny if policy metadata or user context is missing.
- Prevent privilege escalation through profile updates or mass assignment.
- Require reason and audit event for break-glass access; notify privacy/security owner.
- Test horizontal and vertical access control for every sensitive endpoint.
