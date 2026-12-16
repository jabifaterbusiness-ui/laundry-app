-- Add a daily entitlement plan for platform-admin grants only.
ALTER TYPE "SubscriptionPlan" ADD VALUE IF NOT EXISTS 'DAILY';

-- Platform-controlled first-use free-access duration.
CREATE TYPE "FreeAccessDurationUnit" AS ENUM ('WEEKS', 'MONTHS', 'YEARS');

ALTER TABLE "platform_config"
  ADD COLUMN "newBusinessFreeAccessValue" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "newBusinessFreeAccessUnit" "FreeAccessDurationUnit" NOT NULL DEFAULT 'MONTHS';

-- Preserve whether each subscription and period represents the initial trial.
ALTER TABLE "subscriptions"
  ADD COLUMN "isTrial" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "subscription_periods"
  ADD COLUMN "isTrial" BOOLEAN NOT NULL DEFAULT false;
