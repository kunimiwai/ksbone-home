-- Phase 3 hardening: backfill legacy Booking.therapistId rows into Assignment.
-- Legacy bookings did not record the assigning actor, so assignedById becomes
-- nullable and historical rows are stored with NULL rather than a fabricated user.
-- Timestamps are best-effort approximations from legacy booking timestamps.

ALTER TABLE "Assignment" ALTER COLUMN "assignedById" DROP NOT NULL;

-- Close active assignment rows that belong to already terminal bookings.
UPDATE "Assignment" AS a
SET "endedAt" = COALESCE(a."endedAt", b."updatedAt"),
    "endedReason" = COALESCE(a."endedReason", 'MIGRATED_LEGACY_TERMINAL_BOOKING')
FROM "Booking" AS b
WHERE a."bookingId" = b."id"
  AND a."endedAt" IS NULL
  AND b."status" IN ('CANCELLED', 'COMPLETED');

-- Backfill one assignment row per legacy booking that has a therapist and no
-- assignment history yet. Terminal legacy bookings receive an ended row so
-- the partial active-assignment unique index remains consistent.
INSERT INTO "Assignment" (
    "id",
    "bookingId",
    "therapistId",
    "assignedById",
    "reason",
    "assignedAt",
    "endedAt",
    "endedReason"
)
SELECT
    gen_random_uuid(),
    b."id",
    b."therapistId",
    NULL,
    'MIGRATED_LEGACY_ASSIGNMENT',
    b."createdAt",
    CASE
        WHEN b."status" IN ('CANCELLED', 'COMPLETED') THEN b."updatedAt"
        ELSE NULL
    END,
    CASE
        WHEN b."status" IN ('CANCELLED', 'COMPLETED') THEN 'MIGRATED_LEGACY_TERMINAL_BOOKING'
        ELSE NULL
    END
FROM "Booking" AS b
WHERE b."therapistId" IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM "Assignment" AS a
      WHERE a."bookingId" = b."id"
  );
