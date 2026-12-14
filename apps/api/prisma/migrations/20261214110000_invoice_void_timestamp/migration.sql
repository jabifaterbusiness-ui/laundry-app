ALTER TABLE "invoices"
ADD COLUMN "voidedAt" TIMESTAMP(3);

CREATE INDEX "invoices_businessId_voidedAt_idx"
ON "invoices"("businessId", "voidedAt");

-- Existing voided invoices are backfilled from their last update timestamp;
-- future void actions record an exact voidedAt value in the application.
UPDATE "invoices"
SET "voidedAt" = "updatedAt"
WHERE "status" = 'VOID' AND "voidedAt" IS NULL;
