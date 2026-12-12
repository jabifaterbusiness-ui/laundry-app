import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import { recordAuditEvent } from "../../lib/audit.js";

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function minutes(value: string): number {
  if (!TIME_PATTERN.test(value)) return -1;
  const [hour = 0, minute = 0] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function localMinutes(now: Date, timezone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  }
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

type BusinessAccessWindow = {
  timezone: string;
  staffAccessWindowEnabled: boolean;
  staffAccessStartTime: string;
  staffAccessEndTime: string;
};

type AccessWindowOverride = {
  staffAccessWindowEnabled: boolean | null;
  staffAccessStartTime: string | null;
  staffAccessEndTime: string | null;
};

export function evaluateStaffAccessDecision(input: {
  business: BusinessAccessWindow | null;
  user: { staffAccessBlockedUntil: Date | null; securityRole?: string } | null;
  branch?: AccessWindowOverride | null;
  userBranch?: AccessWindowOverride | null;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const { business, user, branch, userBranch } = input;

  if (!user) {
    return {
      allowed: false as const,
      message: "Your staff access could not be verified. Contact management.",
    };
  }

  if (user.securityRole === "BUSINESS_OWNER" || user.securityRole === "PLATFORM_ADMIN") {
    return { allowed: true as const };
  }

  if (user.staffAccessBlockedUntil && now < user.staffAccessBlockedUntil) {
    let releaseTime = user.staffAccessBlockedUntil.toLocaleString();
    try {
      releaseTime = new Intl.DateTimeFormat("en-NG", {
        timeZone: business?.timezone ?? "Africa/Lagos",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(user.staffAccessBlockedUntil);
    } catch {
      // Retain the server-local fallback when the business timezone is invalid.
    }
    return {
      allowed: false as const,
      message: `Your staff access is temporarily restricted until ${releaseTime}. Contact management.`,
    };
  }

  // Some legacy/platform test accounts have no linked Business row. They
  // cannot inherit a business schedule, but an explicit temporary block above
  // still applies. Existing business accounts with a real Business row use
  // the configured timezone and all inheritance levels below.
  if (!business) return { allowed: true as const };

  const enabled =
    userBranch?.staffAccessWindowEnabled ??
    branch?.staffAccessWindowEnabled ??
    business.staffAccessWindowEnabled;
  if (!enabled) return { allowed: true as const };

  const startTime =
    userBranch?.staffAccessStartTime ??
    branch?.staffAccessStartTime ??
    business.staffAccessStartTime;
  const endTime =
    userBranch?.staffAccessEndTime ??
    branch?.staffAccessEndTime ??
    business.staffAccessEndTime;
  const start = minutes(startTime);
  const end = minutes(endTime);

  if (start < 0 || end < 0 || start === end) {
    return {
      allowed: false as const,
      message: "Your staff access window is not configured correctly. Contact management.",
    };
  }

  const current = localMinutes(now, business.timezone);
  const withinWindow = start < end
    ? current >= start && current < end
    : current >= start || current < end;
  if (withinWindow) return { allowed: true as const };

  return {
    allowed: false as const,
    message: `Staff access is available between ${startTime} and ${endTime} (${business.timezone}). Contact management if you need access.`,
  };
}

export async function getStaffAccessDecision(input: {
  userId: string;
  businessId: string | null;
  branchId?: string | null;
  now?: Date;
}) {
  if (!input.businessId) return { allowed: true as const };
  const now = input.now ?? new Date();

  // Login and refresh happen before a branch is selected. Enforce only the
  // temporary management block here; daily schedules are branch-aware and
  // must be checked after branch membership is resolved.
  if (!input.branchId) {
    const user = await prisma.user.findFirst({
      where: { id: input.userId },
      select: { staffAccessBlockedUntil: true, securityRole: true },
    });
    return evaluateStaffAccessDecision({ business: null, user, now });
  }

  const [business, user, userBranch, branch] = await Promise.all([
    prisma.business.findUnique({
      where: { id: input.businessId },
      select: {
        timezone: true,
        staffAccessWindowEnabled: true,
        staffAccessStartTime: true,
        staffAccessEndTime: true,
      },
    }),
    prisma.user.findFirst({
      where: { id: input.userId },
      select: { staffAccessBlockedUntil: true, securityRole: true },
    }),
    prisma.userBranch.findUnique({
      where: { userId_branchId: { userId: input.userId, branchId: input.branchId } },
      select: {
        staffAccessWindowEnabled: true,
        staffAccessStartTime: true,
        staffAccessEndTime: true,
      },
    }),
    prisma.branch.findFirst({
      where: { id: input.branchId, businessId: input.businessId, isActive: true },
      select: {
        staffAccessWindowEnabled: true,
        staffAccessStartTime: true,
        staffAccessEndTime: true,
      },
    }),
  ]);

  return evaluateStaffAccessDecision({ business, user, userBranch, branch, now });
}

export async function assertStaffAccessAllowed(input: {
  userId: string;
  businessId: string | null;
  branchId?: string | null;
  now?: Date;
}) {
  const decision = await getStaffAccessDecision(input);
  if (!decision.allowed) {
    throw new AppError(decision.message, 403);
  }
}

export async function getStaffAccessPolicy(businessId: string, branchId: string) {
  const [business, branch, staff] = await Promise.all([
    prisma.business.findUnique({
      where: { id: businessId },
      select: {
        id: true,
        timezone: true,
        staffAccessWindowEnabled: true,
        staffAccessStartTime: true,
        staffAccessEndTime: true,
      },
    }),
    prisma.branch.findFirst({
      where: { id: branchId, businessId },
      select: {
        id: true,
        name: true,
        staffAccessWindowEnabled: true,
        staffAccessStartTime: true,
        staffAccessEndTime: true,
      },
    }),
    prisma.userBranch.findMany({
      where: {
        branchId,
        user: { businessId, isActive: true, deletedAt: null, securityRole: { not: "BUSINESS_OWNER" } },
      },
      select: {
        staffAccessWindowEnabled: true,
        staffAccessStartTime: true,
        staffAccessEndTime: true,
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
            staffAccessBlockedUntil: true,
            securityRole: true,
          },
        },
      },
      orderBy: { user: { fullName: "asc" } },
    }).then((memberships) => memberships.map((membership) => ({
      ...membership.user,
      staffAccessWindowEnabled: membership.staffAccessWindowEnabled,
      staffAccessStartTime: membership.staffAccessStartTime,
      staffAccessEndTime: membership.staffAccessEndTime,
    }))),
  ]);

  if (!business) throw new AppError("Business not found", 404);
  if (!branch) throw new AppError("Branch not found", 404);
  return { business, branch, staff };
}

export interface StaffAccessPolicyUpdate {
  business: {
    enabled: boolean;
    startTime: string;
    endTime: string;
  };
  branch: {
    enabled: boolean | null;
    startTime: string | null;
    endTime: string | null;
  };
  staff: Array<{
    userId: string;
    enabled: boolean | null;
    startTime: string | null;
    endTime: string | null;
    blockedUntil: Date | null;
  }>;
}

export async function updateStaffAccessPolicy(
  businessId: string,
  branchId: string,
  actorUserId: string,
  correlationId: string | null,
  input: StaffAccessPolicyUpdate,
) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, businessId },
    select: { id: true },
  });
  if (!branch) throw new AppError("Branch not found", 404);

  const staffIds = input.staff.map((entry) => entry.userId);
  const matchingStaff = staffIds.length
    ? await prisma.userBranch.findMany({
        where: {
          branchId,
          userId: { in: staffIds },
          user: { businessId, isActive: true, deletedAt: null },
        },
        select: { userId: true },
      })
    : [];
  if (matchingStaff.length !== staffIds.length) {
    throw new AppError("One or more selected staff members are not active members of this branch", 422);
  }

  await prisma.$transaction([
    prisma.business.update({
      where: { id: businessId },
      data: {
        staffAccessWindowEnabled: input.business.enabled,
        staffAccessStartTime: input.business.startTime,
        staffAccessEndTime: input.business.endTime,
      },
    }),
    prisma.branch.update({
      where: { id: branchId },
      data: {
        staffAccessWindowEnabled: input.branch.enabled,
        staffAccessStartTime: input.branch.startTime,
        staffAccessEndTime: input.branch.endTime,
      },
    }),
    ...input.staff.flatMap((entry) => [
      prisma.userBranch.update({
        where: { userId_branchId: { userId: entry.userId, branchId } },
        data: {
          staffAccessWindowEnabled: entry.enabled,
          staffAccessStartTime: entry.startTime,
          staffAccessEndTime: entry.endTime,
        },
      }),
      prisma.user.update({
        where: { id: entry.userId },
        data: { staffAccessBlockedUntil: entry.blockedUntil },
      }),
    ]),
  ]);

  await recordAuditEvent({
    action: "staff_access.policy.updated",
    entityType: "Branch",
    entityId: branchId,
    businessId,
    actorUserId,
    correlationId,
    metadata: {
      businessWindowEnabled: input.business.enabled,
      branchWindowEnabled: input.branch.enabled,
      staffOverridesUpdated: input.staff.length,
    },
  });

  return getStaffAccessPolicy(businessId, branchId);
}
