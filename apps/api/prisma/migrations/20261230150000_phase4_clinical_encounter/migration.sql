-- Phase 4 additive migration: clinical encounter lifecycle, structured
-- assessment revisions, progress note revisions, and status history.
-- Non-destructive: existing ClinicalEncounter rows are retained and backfilled.

CREATE TYPE "EncounterStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- Legacy placeholder columns remain for backward compatibility but new
-- encounters store structured content in the revision tables below.
ALTER TABLE "ClinicalEncounter"
    ALTER COLUMN "assessment" DROP NOT NULL,
    ALTER COLUMN "intervention" DROP NOT NULL;

ALTER TABLE "ClinicalEncounter"
    ADD COLUMN "customerId" UUID,
    ADD COLUMN "therapistId" UUID,
    ADD COLUMN "status" "EncounterStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    ADD COLUMN "statusReason" TEXT,
    ADD COLUMN "completedAt" TIMESTAMP(3),
    ADD COLUMN "cancelledAt" TIMESTAMP(3),
    ADD COLUMN "releasedToCustomerAt" TIMESTAMP(3),
    ADD COLUMN "releasedById" UUID,
    ADD COLUMN "releasedProgressVersion" INTEGER,
    ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "EncounterStatusHistory" (
    "id" UUID NOT NULL,
    "encounterId" UUID NOT NULL,
    "fromStatus" "EncounterStatus",
    "toStatus" "EncounterStatus" NOT NULL,
    "changedById" UUID,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EncounterStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClinicalAssessmentRevision" (
    "id" UUID NOT NULL,
    "encounterId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "chiefComplaint" TEXT,
    "relevantHistory" TEXT,
    "examinationFindings" TEXT,
    "rehabilitationGoals" TEXT,
    "planAndInterventions" TEXT,
    "outcomeEvaluation" TEXT,
    "changeReason" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicalAssessmentRevision_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClinicalProgressRevision" (
    "id" UUID NOT NULL,
    "encounterId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "sessionSummary" TEXT NOT NULL,
    "followUp" TEXT,
    "changeReason" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicalProgressRevision_pkey" PRIMARY KEY ("id")
);

-- Backfill existing encounters from their booking; legacy rows did not record
-- a separate encounter lifecycle.
UPDATE "ClinicalEncounter" AS e
SET "customerId" = b."customerId",
    "therapistId" = b."therapistId",
    "status" = CASE
        WHEN e."signedAt" IS NOT NULL OR b."status" = 'COMPLETED' THEN 'COMPLETED'::"EncounterStatus"
        WHEN b."status" = 'CANCELLED' THEN 'CANCELLED'::"EncounterStatus"
        ELSE 'IN_PROGRESS'::"EncounterStatus"
    END,
    "completedAt" = CASE
        WHEN e."signedAt" IS NOT NULL OR b."status" = 'COMPLETED' THEN COALESCE(e."signedAt", b."updatedAt")
        ELSE NULL
    END,
    "cancelledAt" = CASE
        WHEN b."status" = 'CANCELLED' AND e."signedAt" IS NULL THEN b."updatedAt"
        ELSE NULL
    END
FROM "Booking" AS b
WHERE e."bookingId" = b."id";

INSERT INTO "EncounterStatusHistory" (
    "id",
    "encounterId",
    "fromStatus",
    "toStatus",
    "changedById",
    "reason",
    "createdAt"
)
SELECT
    gen_random_uuid(),
    e."id",
    NULL,
    e."status",
    NULL,
    'MIGRATED_LEGACY_ENCOUNTER',
    e."createdAt"
FROM "ClinicalEncounter" AS e;

CREATE INDEX "ClinicalEncounter_customerId_status_idx" ON "ClinicalEncounter"("customerId", "status");
CREATE INDEX "ClinicalEncounter_therapistId_status_idx" ON "ClinicalEncounter"("therapistId", "status");

CREATE INDEX "EncounterStatusHistory_encounterId_createdAt_idx" ON "EncounterStatusHistory"("encounterId", "createdAt");

CREATE UNIQUE INDEX "ClinicalAssessmentRevision_encounterId_version_key" ON "ClinicalAssessmentRevision"("encounterId", "version");
CREATE INDEX "ClinicalAssessmentRevision_encounterId_createdAt_idx" ON "ClinicalAssessmentRevision"("encounterId", "createdAt");

CREATE UNIQUE INDEX "ClinicalProgressRevision_encounterId_version_key" ON "ClinicalProgressRevision"("encounterId", "version");
CREATE INDEX "ClinicalProgressRevision_encounterId_createdAt_idx" ON "ClinicalProgressRevision"("encounterId", "createdAt");

ALTER TABLE "ClinicalEncounter" ADD CONSTRAINT "ClinicalEncounter_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClinicalEncounter" ADD CONSTRAINT "ClinicalEncounter_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClinicalEncounter" ADD CONSTRAINT "ClinicalEncounter_releasedById_fkey" FOREIGN KEY ("releasedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EncounterStatusHistory" ADD CONSTRAINT "EncounterStatusHistory_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "ClinicalEncounter"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EncounterStatusHistory" ADD CONSTRAINT "EncounterStatusHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ClinicalAssessmentRevision" ADD CONSTRAINT "ClinicalAssessmentRevision_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "ClinicalEncounter"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClinicalAssessmentRevision" ADD CONSTRAINT "ClinicalAssessmentRevision_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ClinicalProgressRevision" ADD CONSTRAINT "ClinicalProgressRevision_encounterId_fkey" FOREIGN KEY ("encounterId") REFERENCES "ClinicalEncounter"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClinicalProgressRevision" ADD CONSTRAINT "ClinicalProgressRevision_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
