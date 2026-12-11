ALTER TABLE "businesses"
  ADD COLUMN "staffAccessWindowEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "staffAccessStartTime" TEXT NOT NULL DEFAULT '08:00',
  ADD COLUMN "staffAccessEndTime" TEXT NOT NULL DEFAULT '20:00';

ALTER TABLE "branches"
  ADD COLUMN "staffAccessWindowEnabled" BOOLEAN,
  ADD COLUMN "staffAccessStartTime" TEXT,
  ADD COLUMN "staffAccessEndTime" TEXT;

ALTER TABLE "user_branches"
  ADD COLUMN "staffAccessWindowEnabled" BOOLEAN,
  ADD COLUMN "staffAccessStartTime" TEXT,
  ADD COLUMN "staffAccessEndTime" TEXT;

ALTER TABLE "users"
  ADD COLUMN "staffAccessBlockedUntil" TIMESTAMP(3);
