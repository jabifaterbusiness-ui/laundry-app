ALTER TABLE "expenses"
ADD COLUMN "paidAt" TIMESTAMP(3),
ADD COLUMN "paidById" TEXT;

CREATE INDEX "expenses_businessId_paidAt_idx"
ON "expenses"("businessId", "paidAt");

ALTER TABLE "expenses"
ADD CONSTRAINT "expenses_paidById_fkey"
FOREIGN KEY ("paidById") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
