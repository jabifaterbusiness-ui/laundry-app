CREATE TYPE "SubscriptionPeriodStatus" AS ENUM ('ACTIVE', 'QUEUED', 'EXPIRED', 'CANCELLED');

CREATE TABLE "subscription_periods" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "plan" "SubscriptionPlan" NOT NULL,
    "status" "SubscriptionPeriodStatus" NOT NULL DEFAULT 'QUEUED',
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "sourcePaymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "subscription_periods_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "subscription_periods_sourcePaymentId_key"
ON "subscription_periods"("sourcePaymentId");

CREATE INDEX "subscription_periods_businessId_status_startsAt_idx"
ON "subscription_periods"("businessId", "status", "startsAt");

CREATE INDEX "subscription_periods_subscriptionId_status_endsAt_idx"
ON "subscription_periods"("subscriptionId", "status", "endsAt");

ALTER TABLE "subscription_periods"
ADD CONSTRAINT "subscription_periods_businessId_fkey"
FOREIGN KEY ("businessId") REFERENCES "businesses"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "subscription_periods"
ADD CONSTRAINT "subscription_periods_subscriptionId_fkey"
FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "subscription_periods"
ADD CONSTRAINT "subscription_periods_sourcePaymentId_fkey"
FOREIGN KEY ("sourcePaymentId") REFERENCES "subscription_payments"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "subscription_periods" (
  "id", "businessId", "subscriptionId", "plan", "status",
  "startsAt", "endsAt", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  s."businessId",
  s."id",
  s."plan",
  CASE
    WHEN s."status" = 'CANCELLED' THEN 'CANCELLED'::"SubscriptionPeriodStatus"
    WHEN s."endsAt" <= CURRENT_TIMESTAMP THEN 'EXPIRED'::"SubscriptionPeriodStatus"
    WHEN s."startsAt" > CURRENT_TIMESTAMP THEN 'QUEUED'::"SubscriptionPeriodStatus"
    ELSE 'ACTIVE'::"SubscriptionPeriodStatus"
  END,
  s."startsAt",
  s."endsAt",
  s."createdAt",
  CURRENT_TIMESTAMP
FROM "subscriptions" s;
