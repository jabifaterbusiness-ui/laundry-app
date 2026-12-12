ALTER TABLE "subscriptions" ADD COLUMN "currentPeriodEndsAt" TIMESTAMP(3);

UPDATE "subscriptions"
SET "currentPeriodEndsAt" = CASE
  WHEN "status" = 'ACTIVE'
    AND "startsAt" <= CURRENT_TIMESTAMP
    AND "endsAt" > CURRENT_TIMESTAMP
  THEN "endsAt"
  ELSE NULL
END;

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
    WHEN s."status" = 'EXPIRED' THEN 'EXPIRED'::"SubscriptionPeriodStatus"
    WHEN s."endsAt" <= CURRENT_TIMESTAMP THEN 'EXPIRED'::"SubscriptionPeriodStatus"
    WHEN s."startsAt" > CURRENT_TIMESTAMP THEN 'QUEUED'::"SubscriptionPeriodStatus"
    ELSE 'ACTIVE'::"SubscriptionPeriodStatus"
  END,
  s."startsAt",
  s."endsAt",
  s."createdAt",
  CURRENT_TIMESTAMP
FROM "subscriptions" s;


-- 10 Star Laundry's legacy single-row renewal overwrote its still-running
-- administrator-granted monthly entitlement with the later, successfully
-- paid weekly period. The owner confirmed the administrator grant covered
-- 2026-09-16 through 2026-12-16 without interruption. Represent that
-- three-month interval as three consecutive MONTHLY periods, rather than
-- mislabelling a three-month span as one monthly period.
INSERT INTO "subscription_periods" (
  "id", "businessId", "subscriptionId", "plan", "status",
  "startsAt", "endsAt", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  s."businessId",
  s."id",
  'MONTHLY'::"SubscriptionPlan",
  CASE
    WHEN (s."createdAt" + make_interval(months => month_number + 1)) <= CURRENT_TIMESTAMP
      THEN 'EXPIRED'::"SubscriptionPeriodStatus"
    WHEN (s."createdAt" + make_interval(months => month_number)) > CURRENT_TIMESTAMP
      THEN 'QUEUED'::"SubscriptionPeriodStatus"
    ELSE 'ACTIVE'::"SubscriptionPeriodStatus"
  END,
  s."createdAt" + make_interval(months => month_number),
  s."createdAt" + make_interval(months => month_number + 1),
  s."createdAt",
  CURRENT_TIMESTAMP
FROM "subscriptions" s
JOIN "businesses" b ON b."id" = s."businessId"
CROSS JOIN generate_series(0, 2) AS month_number
WHERE s."id" = 'd9447206-264e-422a-8055-d3375b5cedb0'
  AND b."slug" = '10star-laundry'
  AND s."plan" = 'WEEKLY'
  AND s."endsAt" > s."startsAt"
  AND s."createdAt" < s."startsAt"
  AND ABS(EXTRACT(EPOCH FROM (s."startsAt" - (s."createdAt" + INTERVAL '3 months')))) < 1
  AND EXISTS (
    SELECT 1
    FROM "audit_logs" a
    WHERE a."entityId" = s."id"
      AND a."businessId" = s."businessId"
      AND a."action" = 'PLATFORM_SUBSCRIPTION_RENEWED'
      AND a."metadata"->>'plan' = 'MONTHLY'
  )
  AND EXISTS (
    SELECT 1
    FROM "subscription_payments" sp
    WHERE sp."id" = '56e60257-47ee-4db6-aa1a-26d9ee3f0e56'
      AND sp."subscriptionId" = s."id"
      AND sp."status" = 'SUCCESSFUL'
      AND sp."intentId" = '7a1e330c-d31d-49b2-9e5d-3d6f1600283b'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "subscription_periods" p
    WHERE p."subscriptionId" = s."id"
      AND p."status" = 'ACTIVE'
      AND p."startsAt" < s."startsAt"
      AND p."endsAt" > s."createdAt"
  );

-- Restore the summary row to the currently running administrator-granted
-- monthly period. Its currentPeriodEndsAt is the exact start boundary of
-- the already verified weekly period.
UPDATE "subscriptions"
SET
  "plan" = 'MONTHLY',
  "startsAt" = (
    SELECT p."startsAt"
    FROM "subscription_periods" p
    WHERE p."subscriptionId" = "subscriptions"."id"
      AND p."status" = 'ACTIVE'
      AND p."endsAt" = "subscriptions"."startsAt"
    ORDER BY p."startsAt" DESC
    LIMIT 1
  ),
  "currentPeriodEndsAt" = "startsAt",
  "status" = 'ACTIVE'
WHERE "id" = 'd9447206-264e-422a-8055-d3375b5cedb0'
  AND EXISTS (
    SELECT 1 FROM "subscription_periods" p
    WHERE p."subscriptionId" = "subscriptions"."id"
      AND p."status" = 'ACTIVE'
      AND p."endsAt" = "subscriptions"."startsAt"
  );

-- Associate the queued weekly period with its already verified payment.
UPDATE "subscription_periods" p
SET "sourcePaymentId" = sp."id"
FROM "subscription_payments" sp
WHERE p."subscriptionId" = 'd9447206-264e-422a-8055-d3375b5cedb0'
  AND p."plan" = 'WEEKLY'
  AND p."startsAt" = (SELECT s."currentPeriodEndsAt" FROM "subscriptions" s WHERE s."id" = p."subscriptionId")
  AND sp."id" = '56e60257-47ee-4db6-aa1a-26d9ee3f0e56'
  AND sp."subscriptionId" = p."subscriptionId"
  AND sp."status" = 'SUCCESSFUL'
  AND p."sourcePaymentId" IS NULL;
