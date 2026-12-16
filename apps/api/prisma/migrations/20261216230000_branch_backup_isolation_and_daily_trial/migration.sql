-- Add a day-based first-use access duration and an independently encrypted restoration secret per branch.
ALTER TYPE "FreeAccessDurationUnit" ADD VALUE IF NOT EXISTS 'DAYS';

ALTER TABLE "branches"
  ADD COLUMN "backupRestorePasswordCiphertext" TEXT;
