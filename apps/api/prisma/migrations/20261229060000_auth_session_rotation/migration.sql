-- Additive auth-session rotation fields (Phase 2)
ALTER TABLE "AuthSession" ADD COLUMN "previousTokenHash" TEXT;
ALTER TABLE "AuthSession" ADD COLUMN "lastUsedAt" TIMESTAMP(3);
ALTER TABLE "AuthSession" ADD COLUMN "userAgent" TEXT;

CREATE UNIQUE INDEX "AuthSession_previousTokenHash_key" ON "AuthSession"("previousTokenHash");
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");
