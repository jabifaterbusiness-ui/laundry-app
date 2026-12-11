import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { logger } from "../../lib/logger.js";
import { getPlatformConfig } from "../platform/platform-config.service.js";
import { EmailDeliveryError, sendEmail } from "../email/email.service.js";
import { getDashboardReport } from "./reports.service.js";
import { renderOperationalReportEmail } from "./templates/operational-report-email.js";

type Parts = { year: number; month: number; day: number; hour: number; minute: number };
type PeriodType = "DAILY" | "MONTHLY" | "ANNUAL" | "CUSTOM";

function localParts(date: Date, timezone: string): Parts {
  const values = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (key: string) => Number(values.find((part) => part.type === key)?.value ?? NaN);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

function zonedMidnightUtc(year: number, month: number, day: number, timezone: string) {
  const target = Date.UTC(year, month - 1, day);
  let guess = target;
  for (let i = 0; i < 4; i += 1) {
    const p = localParts(new Date(guess), timezone);
    const represented = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const adjustment = target - represented;
    guess += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(guess);
}

export function previousPeriod(type: PeriodType, now: Date, timezone: string) {
  const current = localParts(now, timezone);
  if (type === "DAILY") {
    const previous = new Date(Date.UTC(current.year, current.month - 1, current.day - 1));
    return {
      from: zonedMidnightUtc(previous.getUTCFullYear(), previous.getUTCMonth() + 1, previous.getUTCDate(), timezone),
      to: zonedMidnightUtc(current.year, current.month, current.day, timezone),
      label: previous.toISOString().slice(0, 10),
    };
  }
  if (type === "MONTHLY") {
    const previousMonth = current.month === 1 ? 12 : current.month - 1;
    const previousYear = current.month === 1 ? current.year - 1 : current.year;
    return {
      from: zonedMidnightUtc(previousYear, previousMonth, 1, timezone),
      to: zonedMidnightUtc(current.year, current.month, 1, timezone),
      label: new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" })
        .format(new Date(Date.UTC(previousYear, previousMonth - 1, 1))),
    };
  }
  const year = current.year - 1;
  return {
    from: zonedMidnightUtc(year, 1, 1, timezone),
    to: zonedMidnightUtc(current.year, 1, 1, timezone),
    label: String(year),
  };
}

export function isOperationalReportScheduleDue(type: PeriodType, now: Date, timezone: string, config: {
  dailyHour: number; dailyMinute: number;
  monthlyDayOfMonth: number; monthlyHour: number; monthlyMinute: number;
  annualMonth: number; annualDayOfMonth: number; annualHour: number; annualMinute: number;
}) {
  const p = localParts(now, timezone);
  if (type === "DAILY") return p.hour > config.dailyHour || (p.hour === config.dailyHour && p.minute >= config.dailyMinute);
  if (type === "MONTHLY") {
    if (p.day < config.monthlyDayOfMonth) return false;
    return p.day > config.monthlyDayOfMonth || p.hour > config.monthlyHour ||
      (p.hour === config.monthlyHour && p.minute >= config.monthlyMinute);
  }
  if (p.month < config.annualMonth) return false;
  if (p.month > config.annualMonth) return true;
  if (p.day < config.annualDayOfMonth) return false;
  return p.day > config.annualDayOfMonth || p.hour > config.annualHour ||
    (p.hour === config.annualHour && p.minute >= config.annualMinute);
}

async function sendOne(input: {
  business: {
    id: string; name: string; email: string | null; phone: string | null; website: string | null;
    address: string | null; logoUrl: string | null; receiptPrimaryColor: string | null;
    receiptAccentColor: string | null; receiptBackgroundColor: string | null; receiptTextColor: string | null;
    currencyCode: string;
  };
  branch: { id: string; name: string };
  recipient: { id: string; email: string };
  ownerUserId: string;
  periodType: PeriodType;
  period: { from: Date; to: Date; label: string };
  actorUserId?: string | null;
}) {
  const { business, branch, recipient, periodType, period } = input;
  const unique = {
    businessId: business.id, branchId: branch.id, recipientId: recipient.id,
    periodType, periodStart: period.from, periodEnd: period.to, channel: "EMAIL" as const,
  };
  const existing = await prisma.operationalReportDelivery.findUnique({
    where: { businessId_branchId_recipientId_periodType_periodStart_periodEnd_channel: unique },
  });
  if (existing?.status === "SUBMITTED" || existing?.status === "SENT") return "SKIPPED" as const;
  if (existing?.status === "FAILED" && !existing.retryable) return "SKIPPED" as const;
  if (existing && existing.attemptCount >= 5) return "SKIPPED" as const;
  if (existing?.status === "FAILED" && existing.lastAttemptAt &&
    Date.now() - existing.lastAttemptAt.getTime() < 15 * 60 * 1000) return "SKIPPED" as const;

  const delivery = await prisma.operationalReportDelivery.upsert({
    where: { businessId_branchId_recipientId_periodType_periodStart_periodEnd_channel: unique },
    create: { ...unique, destination: recipient.email, status: "PENDING" },
    update: { destination: recipient.email },
  });
  const attemptCount = delivery.attemptCount + 1;
  await prisma.operationalReportDelivery.update({
    where: { id: delivery.id },
    data: { attemptCount, lastAttemptAt: new Date(), status: "PENDING", failureReason: null, retryable: false },
  });

  try {
    const report = await getDashboardReport(
      { businessId: business.id, branchId: branch.id, userId: input.ownerUserId },
      { from: period.from, to: new Date(period.to.getTime() - 1) },
    );
    const html = renderOperationalReportEmail({
      businessName: business.name,
      branchName: branch.name,
      currencyCode: business.currencyCode,
      periodLabel: period.label,
      businessLogoUrl: business.logoUrl,
      address: business.address,
      phone: business.phone,
      email: business.email,
      website: business.website,
      primaryColor: business.receiptPrimaryColor,
      accentColor: business.receiptAccentColor,
      backgroundColor: business.receiptBackgroundColor,
      textColor: business.receiptTextColor,
      report,
    });
    const result = await sendEmail({
      to: recipient.email,
      subject: business.name + " — " + branch.name + " operational report (" + period.label + ")",
      html,
      fromName: business.name,
      replyTo: business.email,
      idempotencyKey: "operational-report:" + delivery.id,
      feature: "report",
    });
    await prisma.operationalReportDelivery.update({
      where: { id: delivery.id },
      data: { status: "SUBMITTED", providerMessageId: result.id, sentAt: new Date(), failureReason: null, retryable: false },
    });
    await recordAuditEvent({
      action: "operational_report.delivery_submitted",
      entityType: "OperationalReportDelivery",
      entityId: delivery.id,
      businessId: business.id,
      actorUserId: input.actorUserId ?? null,
      correlationId: null,
      metadata: { branchId: branch.id, recipientId: recipient.id, periodType, channel: "EMAIL" },
    });
    return "SUBMITTED" as const;
  } catch (error) {
    const retryable = error instanceof EmailDeliveryError ? error.retryable : true;
    await prisma.operationalReportDelivery.update({
      where: { id: delivery.id },
      data: { status: "FAILED", failureReason: "Operational report delivery failed.", retryable },
    });
    logger.warn({ businessId: business.id, branchId: branch.id, periodType, errorType: error instanceof Error ? error.name : typeof error },
      "Operational report delivery failed.");
    return "FAILED" as const;
  }
}

async function loadBusinesses() {
  return prisma.business.findMany({
    where: { isActive: true, operationalReportConfig: { is: { enabled: true } } },
    select: {
      id: true, name: true, email: true, phone: true, website: true, address: true,
      logoUrl: true, receiptPrimaryColor: true, receiptAccentColor: true,
      receiptBackgroundColor: true, receiptTextColor: true, timezone: true, currencyCode: true,
      operationalReportConfig: { select: {
        enabled: true, dailyEnabled: true, dailyHour: true, dailyMinute: true,
        monthlyEnabled: true, monthlyDayOfMonth: true, monthlyHour: true, monthlyMinute: true,
        annualEnabled: true, annualMonth: true, annualDayOfMonth: true, annualHour: true, annualMinute: true,
      } },
      branches: { where: { isActive: true }, select: { id: true, name: true } },
      users: { where: { isActive: true, securityRole: "BUSINESS_OWNER" }, select: { id: true }, take: 1 },
      financialStatementRecipients: {
        where: { enabled: true, user: { isActive: true } },
        select: { id: true, user: { select: { email: true } } },
      },
    },
  });
}

export async function sendCustomOperationalReport(input: {
  businessId: string;
  branchId: string;
  userId: string;
  actorUserId: string;
  from: Date;
  to: Date;
}) {
  if (input.from >= input.to) throw new Error("The report start date must be before its end date.");
  const [business, branch, recipients] = await Promise.all([
    prisma.business.findUnique({
      where: { id: input.businessId },
      select: {
        id: true, name: true, email: true, phone: true, website: true, address: true,
        logoUrl: true, receiptPrimaryColor: true, receiptAccentColor: true,
        receiptBackgroundColor: true, receiptTextColor: true, currencyCode: true,
      },
    }),
    prisma.branch.findFirst({
      where: { id: input.branchId, businessId: input.businessId, isActive: true },
      select: { id: true, name: true },
    }),
    prisma.financialStatementRecipient.findMany({
      where: { businessId: input.businessId, enabled: true, user: { isActive: true } },
      select: { id: true, user: { select: { email: true } } },
    }),
  ]);
  if (!business || !branch) throw new Error("Business or branch could not be found.");
  const emailRecipients = recipients
    .filter((recipient) => recipient.user.email)
    .map((recipient) => ({ id: recipient.id, email: recipient.user.email }));
  if (emailRecipients.length === 0) {
    return { submitted: 0, failed: 0, skipped: 0, message: "No enabled email recipients are configured under Finance." };
  }
  const period = {
    from: input.from,
    to: input.to,
    label: input.from.toLocaleDateString("en-NG") + " – " + new Date(input.to.getTime() - 1).toLocaleDateString("en-NG"),
  };
  const results = await Promise.all(emailRecipients.map((recipient) => sendOne({
    business,
    branch,
    recipient,
    ownerUserId: input.userId,
    periodType: "CUSTOM",
    period,
    actorUserId: input.actorUserId,
  })));
  return {
    submitted: results.filter((result) => result === "SUBMITTED").length,
    failed: results.filter((result) => result === "FAILED").length,
    skipped: results.filter((result) => result === "SKIPPED").length,
    message: "Custom operational report delivery processed.",
  };
}

export async function processScheduledOperationalReports(now = new Date()) {
  const platform = await getPlatformConfig();
  if (!platform.automatedNotificationsEnabled) return { businessesScanned: 0 };
  const businesses = await loadBusinesses();
  for (const business of businesses) {
    const config = business.operationalReportConfig;
    const ownerUserId = business.users[0]?.id;
    if (!config || !ownerUserId) continue;
    const recipients = business.financialStatementRecipients
      .filter((recipient) => recipient.user.email)
      .map((recipient) => ({ id: recipient.id, email: recipient.user.email! }));
    if (recipients.length === 0) continue;

    const types: PeriodType[] = [
      ...(config.dailyEnabled && isOperationalReportScheduleDue("DAILY", now, business.timezone, config) ? ["DAILY" as const] : []),
      ...(config.monthlyEnabled && isOperationalReportScheduleDue("MONTHLY", now, business.timezone, config) ? ["MONTHLY" as const] : []),
      ...(config.annualEnabled && isOperationalReportScheduleDue("ANNUAL", now, business.timezone, config) ? ["ANNUAL" as const] : []),
    ];
    for (const type of types) {
      const period = previousPeriod(type, now, business.timezone);
      for (const branch of business.branches) {
        for (const recipient of recipients) {
          await sendOne({
            business, branch, recipient, ownerUserId, periodType: type, period,
          });
        }
      }
    }
  }
  return { businessesScanned: businesses.length };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

export function startOperationalReportScheduler() {
  if (schedulerTimer) return;
  const run = () => {
    void processScheduledOperationalReports().catch((error) => {
      logger.error({ errorType: error instanceof Error ? error.name : typeof error }, "Operational report scheduler failed.");
    });
  };
  schedulerTimer = setInterval(run, 60_000);
  schedulerTimer.unref?.();
  run();
  logger.info("Daily, monthly and annual operational report scheduler started.");
}

export function stopOperationalReportScheduler() {
  if (!schedulerTimer) return;
  clearInterval(schedulerTimer);
  schedulerTimer = null;
}
