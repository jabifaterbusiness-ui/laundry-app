CREATE TYPE "OperationalReportPeriodType" AS ENUM ('DAILY', 'MONTHLY', 'ANNUAL', 'CUSTOM');

CREATE TABLE "operational_report_configs" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "dailyEnabled" BOOLEAN NOT NULL DEFAULT false,
  "dailyHour" INTEGER NOT NULL DEFAULT 8,
  "dailyMinute" INTEGER NOT NULL DEFAULT 0,
  "dailyEmailEnabled" BOOLEAN NOT NULL DEFAULT true,
  "dailyWhatsappEnabled" BOOLEAN NOT NULL DEFAULT false,
  "monthlyEnabled" BOOLEAN NOT NULL DEFAULT false,
  "monthlyDayOfMonth" INTEGER NOT NULL DEFAULT 1,
  "monthlyHour" INTEGER NOT NULL DEFAULT 8,
  "monthlyMinute" INTEGER NOT NULL DEFAULT 0,
  "monthlyEmailEnabled" BOOLEAN NOT NULL DEFAULT true,
  "monthlyWhatsappEnabled" BOOLEAN NOT NULL DEFAULT false,
  "annualEnabled" BOOLEAN NOT NULL DEFAULT false,
  "annualMonth" INTEGER NOT NULL DEFAULT 1,
  "annualDayOfMonth" INTEGER NOT NULL DEFAULT 1,
  "annualHour" INTEGER NOT NULL DEFAULT 8,
  "annualMinute" INTEGER NOT NULL DEFAULT 0,
  "annualEmailEnabled" BOOLEAN NOT NULL DEFAULT true,
  "annualWhatsappEnabled" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "operational_report_configs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "operational_report_configs_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "operational_report_configs_schedule_check" CHECK (
    "dailyHour" BETWEEN 0 AND 23 AND "dailyMinute" BETWEEN 0 AND 59
    AND "monthlyDayOfMonth" BETWEEN 1 AND 28
    AND "monthlyHour" BETWEEN 0 AND 23 AND "monthlyMinute" BETWEEN 0 AND 59
    AND "annualMonth" BETWEEN 1 AND 12 AND "annualDayOfMonth" BETWEEN 1 AND 28
    AND "annualHour" BETWEEN 0 AND 23 AND "annualMinute" BETWEEN 0 AND 59
  )
);
CREATE UNIQUE INDEX "operational_report_configs_businessId_key"
  ON "operational_report_configs"("businessId");

CREATE TABLE "operational_report_deliveries" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "periodType" "OperationalReportPeriodType" NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "channel" "FinancialStatementChannel" NOT NULL,
  "status" "FinancialStatementDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "destination" TEXT NOT NULL,
  "providerMessageId" TEXT,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "lastAttemptAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "retryable" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "operational_report_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "operational_report_deliveries_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "operational_report_deliveries_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "operational_report_deliveries_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "financial_statement_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "operational_report_deliveries_period_check" CHECK ("periodEnd" > "periodStart")
);
CREATE UNIQUE INDEX "operational_report_deliveries_idempotency_key"
  ON "operational_report_deliveries"("businessId", "branchId", "recipientId", "periodType", "periodStart", "periodEnd", "channel");
CREATE INDEX "operational_report_deliveries_business_period_idx"
  ON "operational_report_deliveries"("businessId", "periodType", "periodStart", "periodEnd");
CREATE INDEX "operational_report_deliveries_branch_status_idx"
  ON "operational_report_deliveries"("branchId", "status");
CREATE INDEX "operational_report_deliveries_recipient_status_idx"
  ON "operational_report_deliveries"("recipientId", "status");
