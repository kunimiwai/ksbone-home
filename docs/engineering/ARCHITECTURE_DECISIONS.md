# Architecture Decisions — KSBONE Home

## ADR-001: Mobile + Web Back-office
- Customer and Physiotherapist: React Native + Expo mobile application.
- Admin, FAT, Management and Superadmin: Next.js web back-office.
- NestJS API is the single business API for both clients.

## ADR-002: Product and data separation
KSBONE Home is a separate product and data domain from Senzu Home. No shared patient tables, credentials, payment records, or clinical records.

## ADR-003: Roles
- CUSTOMER
- FISIOTERAPIS
- ADMIN
- FAT
- MANAGEMENT
- SUPERADMIN

Role constants in this repository are descriptive only. Server-side authorization guards and object-level access checks must be implemented before any protected workflow is exposed.

## ADR-004: Clinical privacy
FAT and Management do not receive access to clinical notes, diagnoses, assessments or detailed patient records by default. Finance receives only the minimum billing references and amounts required for reconciliation.

## ADR-005: Integrations
Payment gateway, OTP, WhatsApp, Maps/GPS and Accurate Online remain provider adapters. Credentials must be stored in deployment secret management, never committed.

## ADR-006: Clinical governance
Assessment templates, contraindications, exercise prescriptions, escalation and referral rules must be approved by the clinical lead. Software must not autonomously diagnose or determine treatment dosage.
