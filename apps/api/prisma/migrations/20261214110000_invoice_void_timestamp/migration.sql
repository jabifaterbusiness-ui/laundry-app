ALTER TABLE "invoices"
ADD COLUMN "voidedAt" TIMESTAMP(3);

CREATE INDEX "invoices_businessId_voidedAt_idx"
ON "invoices"("businessId", "voidedAt");
