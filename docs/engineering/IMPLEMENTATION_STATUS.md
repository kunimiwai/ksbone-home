# Implementation Status

| Area                                       | Status                                                                                                                       |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Monorepo layout                            | Scaffolded                                                                                                                   |
| Expo mobile shell                          | Scaffolded                                                                                                                   |
| Next.js back-office shell                  | Scaffolded                                                                                                                   |
| NestJS API health endpoint                 | Scaffolded                                                                                                                   |
| Shared role constants                      | Scaffolded; not enforcement                                                                                                  |
| PostgreSQL local compose                   | Scaffolded                                                                                                                   |
| Authentication / sessions                  | Not implemented                                                                                                              |
| Server-side RBAC / object authorization    | Not implemented                                                                                                              |
| Prisma schema / migrations                 | Initial versioned migration + synthetic local seed implemented (local/CI isolated DB only; remaining domain models deferred) |
| Booking and scheduling                     | Not implemented                                                                                                              |
| Clinical record workflows                  | Not implemented                                                                                                              |
| FAT finance workflows                      | Not implemented                                                                                                              |
| Payment / OTP / WhatsApp / Maps / Accurate | Not implemented                                                                                                              |
| Audit logging / consent / retention        | Not implemented                                                                                                              |
| Production deployment                      | Not implemented                                                                                                              |

Do not use this foundation with real patient data until security, privacy, clinical and operational acceptance criteria are met.
