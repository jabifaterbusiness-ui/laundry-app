CREATE TABLE "staff_access_schedules" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "branchId" TEXT,
  "userId" TEXT,
  "daysOfWeek" INTEGER[] NOT NULL DEFAULT ARRAY[0,1,2,3,4,5,6],
  "startTime" TEXT NOT NULL,
  "endTime" TEXT NOT NULL,
  "isEnabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "staff_access_schedules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "staff_access_schedules_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "staff_access_schedules_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "staff_access_schedules_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "staff_access_schedules_time_check" CHECK (
    "startTime" ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "endTime" ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'
    AND "startTime" <> "endTime"
  ),
  CONSTRAINT "staff_access_schedules_days_check" CHECK (
    cardinality("daysOfWeek") BETWEEN 1 AND 7
    AND "daysOfWeek" <@ ARRAY[0,1,2,3,4,5,6]
  )
);

CREATE UNIQUE INDEX "staff_access_schedules_business_default_key"
  ON "staff_access_schedules"("businessId")
  WHERE "branchId" IS NULL AND "userId" IS NULL;
CREATE UNIQUE INDEX "staff_access_schedules_branch_key"
  ON "staff_access_schedules"("branchId")
  WHERE "branchId" IS NOT NULL AND "userId" IS NULL;
CREATE UNIQUE INDEX "staff_access_schedules_user_default_key"
  ON "staff_access_schedules"("userId")
  WHERE "userId" IS NOT NULL AND "branchId" IS NULL;
CREATE UNIQUE INDEX "staff_access_schedules_user_branch_key"
  ON "staff_access_schedules"("userId", "branchId")
  WHERE "userId" IS NOT NULL AND "branchId" IS NOT NULL;
CREATE INDEX "staff_access_schedules_businessId_idx" ON "staff_access_schedules"("businessId");
CREATE INDEX "staff_access_schedules_branchId_idx" ON "staff_access_schedules"("branchId");
CREATE INDEX "staff_access_schedules_userId_idx" ON "staff_access_schedules"("userId");

CREATE TABLE "staff_access_blocks" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "branchId" TEXT,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "isAllowed" BOOLEAN NOT NULL DEFAULT false,
  "reason" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "staff_access_blocks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "staff_access_blocks_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "staff_access_blocks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "staff_access_blocks_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "staff_access_blocks_period_check" CHECK ("endsAt" > "startsAt"),
  CONSTRAINT "staff_access_blocks_reason_check" CHECK (length(btrim("reason")) > 0)
);
CREATE INDEX "staff_access_blocks_businessId_userId_startsAt_endsAt_idx"
  ON "staff_access_blocks"("businessId", "userId", "startsAt", "endsAt");
CREATE INDEX "staff_access_blocks_branchId_userId_startsAt_endsAt_idx"
  ON "staff_access_blocks"("branchId", "userId", "startsAt", "endsAt");
