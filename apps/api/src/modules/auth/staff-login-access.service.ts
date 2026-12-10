import type { Role } from "@prisma/client";

export const STAFF_LOGIN_BLOCKED_MESSAGE =
  "You can't login at this time. Please contact your management.";

export interface StaffLoginUserPolicy {
  securityRole: Role;
  businessId: string | null;
  staffLoginLogoutTime?: string | null;
  staffLoginResumeAtLocal?: string | null;
  staffLoginRestrictionExempt?: boolean;
}

export interface StaffLoginBusinessPolicy {
  timezone: string;
  staffLoginRestrictionEnabled: boolean;
  staffLoginDefaultLogoutTime: string;
  staffLoginDefaultResumeTime: string;
}

function localDateTimeParts(now: Date, timeZone: string) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Lagos",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  }

  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((part) => [part.type, part.value]),
  );
  return {
    dateTime: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** Pure policy evaluator shared by password login, refresh, and active requests. */
export function isStaffLoginAllowed(
  user: StaffLoginUserPolicy,
  business: StaffLoginBusinessPolicy | null | undefined,
  now = new Date(),
): boolean {
  if (
    user.securityRole !== "STAFF" ||
    !user.businessId ||
    user.staffLoginRestrictionExempt ||
    !business?.staffLoginRestrictionEnabled
  ) {
    return true;
  }

  const local = localDateTimeParts(now, business.timezone || "Africa/Lagos");

  if (user.staffLoginResumeAtLocal && local.dateTime < user.staffLoginResumeAtLocal) {
    return false;
  }

  const resumeTime = business.staffLoginDefaultResumeTime;
  const logoutTime = user.staffLoginLogoutTime || business.staffLoginDefaultLogoutTime;

  // Equal boundaries represent a closed access window and fail closed.
  if (resumeTime === logoutTime) return false;

  if (resumeTime < logoutTime) {
    return local.time >= resumeTime && local.time < logoutTime;
  }

  // Overnight window, e.g. 20:00–08:00.
  return local.time >= resumeTime || local.time < logoutTime;
}
