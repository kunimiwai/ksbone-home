-- Phase 3 additive migration: booking service snapshots, idempotency key,
-- status history and therapist assignment history. No destructive statements.

ALTER TABLE "Booking" ADD COLUMN "serviceNameSnapshot" TEXT;
ALTER TABLE "Booking" ADD COLUMN "serviceDurationMinutesSnapshot" INTEGER;
ALTER TABLE "Booking" ADD COLUMN "serviceDescriptionSnapshot" TEXT;
ALTER TABLE "Booking" ADD COLUMN "idempotencyKey" VARCHAR(128);

CREATE TABLE "BookingStatusHistory" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "fromStatus" "BookingStatus",
    "toStatus" "BookingStatus" NOT NULL,
    "changedById" UUID,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Assignment" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "assignedById" UUID NOT NULL,
    "reason" TEXT,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endedReason" TEXT,

    CONSTRAINT "Assignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Booking_customerId_idempotencyKey_key" ON "Booking"("customerId", "idempotencyKey");
CREATE INDEX "BookingStatusHistory_bookingId_createdAt_idx" ON "BookingStatusHistory"("bookingId", "createdAt");
CREATE INDEX "Assignment_bookingId_assignedAt_idx" ON "Assignment"("bookingId", "assignedAt");
CREATE INDEX "Assignment_therapistId_assignedAt_idx" ON "Assignment"("therapistId", "assignedAt");
-- At most one active (not yet ended) assignment row per booking.
CREATE UNIQUE INDEX "Assignment_active_booking_key" ON "Assignment"("bookingId") WHERE "endedAt" IS NULL;

ALTER TABLE "BookingStatusHistory" ADD CONSTRAINT "BookingStatusHistory_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BookingStatusHistory" ADD CONSTRAINT "BookingStatusHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill service snapshots for pre-Phase 3 bookings so history stays readable.
UPDATE "Booking" AS b
SET "serviceNameSnapshot" = s."name",
    "serviceDurationMinutesSnapshot" = s."durationMinutes",
    "serviceDescriptionSnapshot" = s."description"
FROM "Service" AS s
WHERE s."id" = b."serviceId"
  AND (
    b."serviceNameSnapshot" IS NULL
    OR b."serviceDurationMinutesSnapshot" IS NULL
    OR b."serviceDescriptionSnapshot" IS NULL
  );

-- Backfill an initial status history row for existing bookings.
INSERT INTO "BookingStatusHistory" ("id", "bookingId", "fromStatus", "toStatus", "changedById", "reason", "createdAt")
SELECT gen_random_uuid(), b."id", NULL, b."status", NULL, 'MIGRATED_EXISTING_BOOKING', b."createdAt"
FROM "Booking" AS b
WHERE NOT EXISTS (
    SELECT 1 FROM "BookingStatusHistory" AS h WHERE h."bookingId" = b."id"
);
