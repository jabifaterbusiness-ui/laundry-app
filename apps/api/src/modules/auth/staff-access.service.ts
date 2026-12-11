import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";

type StaffAccessInput = {
  businessId: string;
  userId: string;
  branchId?: string;
  now?: Date;
};

type ScheduleRow = {
  id: string;
  branchId: string | null;
  userId: string | null;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  isEnabled: boolean;
};

function localClock(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekdays: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  const weekday = weekdays[values.weekday ?? ""];
  const hour = Number(values.hour);
  const minute = Number(values.minute);
  if (weekday === undefined || !Number.isInteger(hour) || !Number.isInteger(minute)) {
    throw new AppError("Unable to evaluate the staff access schedule", 503);
  }
  return { weekday, minuteOfDay: hour * 60 + minute };
}

export function isWithinStaffSchedule(
  schedule: Pick<ScheduleRow, "daysOfWeek" | "startTime" | "endTime" | "isEnabled">,
  now: Date,
  timezone: string,
): boolean {
  if (!schedule.isEnabled) return true;
  const [startHour, startMinute] = schedule.startTime.split(":");
  const [endHour, endMinute] = schedule.endTime.split(":");
  const start = Number(startHour) * 60 + Number(startMinute);
  const end = Number(endHour) * 60 + Number(endMinute);
  const { weekday, minuteOfDay } = localClock(now, timezone);
  const activeDays = new Set(schedule.daysOfWeek);

  if (start < end) {
    return activeDays.has(weekday) && minuteOfDay >= start && minuteOfDay < end;
  }

  // Overnight windows belong to the day on which they start. For example,
  // a Monday 20:00-08:00 window remains open on Tuesday until 08:00.
  const previousDay = (weekday + 6) % 7;
  return (activeDays.has(weekday) && minuteOfDay >= start) ||
    (activeDays.has(previousDay) && minuteOfDay < end);
}

export function localDateTimeToUtc(value: string, timezone: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new AppError("Enter a valid local date and time", 422);
  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const target = {
    year: Number(yearText), month: Number(monthText), day: Number(dayText),
    hour: Number(hourText), minute: Number(minuteText),
  };
  const naiveUtc = Date.UTC(target.year, target.month - 1, target.day, target.hour, target.minute);
  if (
    new Date(naiveUtc).getUTCFullYear() !== target.year ||
    new Date(naiveUtc).getUTCMonth() + 1 !== target.month ||
    new Date(naiveUtc).getUTCDate() !== target.day ||
    target.hour > 23 || target.minute > 59
  ) throw new AppError("Enter a valid local date and time", 422);

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
  } catch {
    throw new AppError("The business timezone is invalid. Contact management.", 503);
  }
  let candidate = naiveUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(candidate)).map((part) => [part.type, part.value]));
    const representedAsUtc = Date.UTC(
      Number(parts.year), Number(parts.month) - 1, Number(parts.day),
      Number(parts.hour), Number(parts.minute),
    );
    const delta = naiveUtc - representedAsUtc;
    if (delta === 0) break;
    candidate += delta;
  }

  // Resolve DST ambiguity deterministically to the earlier instant. A local
  // time skipped by a spring-forward transition is rejected, not shifted.
  const candidates = [candidate, ...[-180, -120, -90, -60, -30, 30, 60, 90, 120, 180].map((minutes) => candidate + minutes * 60_000)];
  const matches = candidates.filter((instant) => {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
    return Number(parts.year) === target.year &&
      Number(parts.month) === target.month &&
      Number(parts.day) === target.day &&
      Number(parts.hour) === target.hour &&
      Number(parts.minute) === target.minute;
  }).sort((a, b) => a - b);
  if (matches.length === 0) {
    throw new AppError("That local time does not exist because of a daylight-saving clock change", 422);
  }
  const selected = matches[0];
  if (selected === undefined) throw new AppError("Unable to resolve the local date and time", 422);
  return new Date(selected);
}

function selectSchedule(rows: ScheduleRow[], userId: string, branchId?: string) {
  const precedence = [
    (row: ScheduleRow) => row.userId === userId && row.branchId === (branchId ?? null),
    (row: ScheduleRow) => row.userId === userId && row.branchId === null,
    (row: ScheduleRow) => branchId !== undefined && row.branchId === branchId && row.userId === null,
    (row: ScheduleRow) => row.userId === null && row.branchId === null,
  ];
  for (const matches of precedence) {
    const selected = rows.find(matches);
    if (selected) return selected;
  }
  return null;
}

type AccessOverrideRow = {
  id: string;
  branchId: string | null;
  isAllowed: boolean;
  startsAt: Date;
  createdAt: Date;
};

async function loadStaffAccessData(input: Pick<StaffAccessInput, "businessId" | "userId" | "now">, branchIds: string[]) {
  const branchScopes = branchIds.length
    ? [{ branchId: { in: branchIds }, userId: null }]
    : [];
  const overrideScopes = branchIds.length
    ? [{ branchId: { in: branchIds } }]
    : [];

  const [business, schedules, overrides] = await Promise.all([
    prisma.business.findUnique({
      where: { id: input.businessId },
      select: { timezone: true },
    }),
    prisma.staffAccessSchedule.findMany({
      where: {
        businessId: input.businessId,
        OR: [
          { userId: input.userId },
          ...branchScopes,
          { userId: null, branchId: null },
        ],
      },
      select: {
        id: true, branchId: true, userId: true, daysOfWeek: true,
        startTime: true, endTime: true, isEnabled: true,
      },
    }),
    prisma.staffAccessBlock.findMany({
      where: {
        businessId: input.businessId,
        userId: input.userId,
        revokedAt: null,
        startsAt: { lte: input.now ?? new Date() },
        endsAt: { gt: input.now ?? new Date() },
        OR: [{ branchId: null }, ...overrideScopes],
      },
      orderBy: [{ startsAt: "desc" }, { createdAt: "desc" }],
      select: { id: true, branchId: true, isAllowed: true, startsAt: true, createdAt: true },
    }),
  ]);

  if (!business) {
    throw new AppError("Staff access could not be verified. Contact management.", 403);
  }
  return {
    timezone: business.timezone || "Africa/Lagos",
    schedules: schedules as ScheduleRow[],
    overrides: overrides as AccessOverrideRow[],
  };
}

function evaluateStaffAccess(
  input: StaffAccessInput,
  data: { timezone: string; schedules: ScheduleRow[]; overrides: AccessOverrideRow[] },
  now: Date,
): void {
  const relevantOverrides = data.overrides
    .filter((override) => override.branchId === null || override.branchId === (input.branchId ?? null))
    .sort((a, b) =>
      Number(b.branchId === input.branchId) - Number(a.branchId === input.branchId) ||
      b.startsAt.getTime() - a.startsAt.getTime() ||
      b.createdAt.getTime() - a.createdAt.getTime(),
    );
  const activeOverride = relevantOverrides[0];
  if (activeOverride && !activeOverride.isAllowed) {
    throw new AppError("Your access is temporarily suspended. Please contact management.", 403);
  }
  if (activeOverride?.isAllowed) return;

  const schedule = selectSchedule(data.schedules, input.userId, input.branchId);
  if (!schedule) return;

  let allowed = false;
  try {
    allowed = isWithinStaffSchedule(schedule, now, data.timezone);
  } catch {
    throw new AppError("Staff access schedule is invalid. Please contact management.", 403);
  }
  if (!allowed) {
    throw new AppError("Your access time has ended. Please contact management.", 403);
  }
}

/**
 * Login and session-wide checks are allowed when at least one assigned branch
 * is currently accessible. All policy data is loaded once per request rather
 * than querying the database separately for every branch.
 */
export async function assertStaffLoginAccess(input: Omit<StaffAccessInput, "branchId">): Promise<void> {
  const now = input.now ?? new Date();
  const memberships = await prisma.userBranch.findMany({
    where: { userId: input.userId, branch: { is: { businessId: input.businessId, isActive: true } } },
    select: { branchId: true },
  });
  const branchIds = [...new Set(memberships.map((membership) => membership.branchId))];
  const data = await loadStaffAccessData({ ...input, now }, branchIds);

  if (branchIds.length === 0) {
    return evaluateStaffAccess(input, data, now);
  }

  let lastError: unknown;
  for (const branchId of branchIds) {
    try {
      evaluateStaffAccess({ ...input, branchId }, data, now);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  throw new AppError("Your access time has ended. Please contact management.", 403);
}

/**
 * Enforces the most-specific active staff policy using the business timezone.
 * An absent policy leaves existing access unchanged. A disabled policy is an
 * explicit override that removes inherited schedule restrictions.
 */
export async function assertStaffAccess(input: StaffAccessInput): Promise<void> {
  const now = input.now ?? new Date();
  const data = await loadStaffAccessData(
    { businessId: input.businessId, userId: input.userId, now },
    input.branchId ? [input.branchId] : [],
  );
  evaluateStaffAccess(input, data, now);
}
