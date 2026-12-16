-- Add a day-based first-use access duration and a separate encrypted credential store for each branch.
ALTER TYPE "FreeAccessDurationUnit" ADD VALUE IF NOT EXISTS 'DAYS';

CREATE TABLE "branch_backup_credentials" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "passwordCiphertext" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "branch_backup_credentials_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "branch_backup_credentials_branchId_key" ON "branch_backup_credentials"("branchId");
CREATE INDEX "branch_backup_credentials_businessId_idx" ON "branch_backup_credentials"("businessId");

ALTER TABLE "branch_backup_credentials"
  ADD CONSTRAINT "branch_backup_credentials_businessId_fkey"
  FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "branch_backup_credentials"
  ADD CONSTRAINT "branch_backup_credentials_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
