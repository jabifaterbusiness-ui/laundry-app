ALTER TABLE "businesses"
  ADD COLUMN "staffLoginRestrictionEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "staffLoginDefaultLogoutTime" TEXT NOT NULL DEFAULT '20:00',
  ADD COLUMN "staffLoginDefaultResumeTime" TEXT NOT NULL DEFAULT '08:00';

ALTER TABLE "users"
  ADD COLUMN "staffLoginLogoutTime" TEXT,
  ADD COLUMN "staffLoginResumeAtLocal" TEXT,
  ADD COLUMN "staffLoginRestrictionExempt" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "businesses"
  ADD CONSTRAINT "businesses_staff_login_logout_time_check"
  CHECK ("staffLoginDefaultLogoutTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "businesses_staff_login_resume_time_check"
  CHECK ("staffLoginDefaultResumeTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

ALTER TABLE "users"
  ADD CONSTRAINT "users_staff_login_logout_time_check"
  CHECK ("staffLoginLogoutTime" IS NULL OR "staffLoginLogoutTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT "users_staff_login_resume_at_local_check"
  CHECK ("staffLoginResumeAtLocal" IS NULL OR "staffLoginResumeAtLocal" ~ '^\d{4}-\d{2}-\d{2}T([01][0-9]|2[0-3]):[0-5][0-9]$');
