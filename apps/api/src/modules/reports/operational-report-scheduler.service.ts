import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { logger } from "../../lib/logger.js";
import { getPlatformConfig } from "../platform/platform-config.service.js";
import { EmailDeliveryError, sendEmail } from "../email/email.service.js";
import { readBusinessLogo } from "../businesses/business-branding.storage.js";
import { getDashboardReport } from "./reports.service.js";
import { renderOperationalReportEmail } from "./templates/operational-report-email.js";
import { renderOperationalReportImage } from "./templates/operational-report-image.js";
import { sendStaffReportWhatsApp } from "./staff-report-whatsapp-delivery.service.js";

type Parts = { year: number; month: number; day: number; hour: number; minute: number };
type PeriodType = "DAILY" | "MONTHLY" | "ANNUAL" | "CUSTOM";
type ReportPeriod = { from: Date; to: Date; label: string };
type ReportBusiness = {
  id: string; name: string; email: string | null; phone: string | null; website: string | null;
  address: string | null; logoUrl: string | null; receiptPrimaryColor: string | null;
  receiptAccentColor: string | null; receiptBackgroundColor: string | null; receiptTextColor: string | null;
  currencyCode: string;
};
type ReportRecipient = {
  id: string;
  email: string | null;
  whatsappNumber: string | null;
  whatsappOptInAt: Date | null;
  whatsappOptInSource: string | null;
};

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

export function previousPeriod(type: PeriodType, now: Date, timezone: string): ReportPeriod {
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

export function isOperationalReportDeliveryComplete(
  existing: { status: string; retryable: boolean; attemptCount: number; lastAttemptAt: Date | null } | null,
  now = new Date(),
) {
  if (existing?.status === "SUBMITTED" || existing?.status === "SENT") return true;
  if (
    existing?.status === "PENDING" &&
    existing.lastAttemptAt &&
    now.getTime() - existing.lastAttemptAt.getTime() < 15 * 60 * 1000
  ) return true;
  if (existing?.status === "FAILED" && !existing.retryable) return true;
  if (existing && existing.attemptCount >= 5) return true;
  if (existing?.status === "FAILED" && existing.lastAttemptAt &&
    Date.now() - existing.lastAttemptAt.getTime() < 15 * 60 * 1000) return true;
  return false;
}

async function sendOne(input: {
  business: ReportBusiness;
  branch: { id: string; name: string };
  recipient: { id: string; email: string };
  ownerUserId: string;
  periodType: PeriodType;
  period: ReportPeriod;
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
  if (isOperationalReportDeliveryComplete(existing)) return "SKIPPED" as const;
  const delivery = await prisma.operationalReportDelivery.upsert({
    where: { businessId_branchId_recipientId_periodType_periodStart_periodEnd_channel: unique },
    create: { ...unique, destination: recipient.email, status: "PENDING" },
    update: { destination: recipient.email },
  });
  await prisma.operationalReportDelivery.update({
    where: { id: delivery.id },
    data: { attemptCount: { increment: 1 }, lastAttemptAt: new Date(), status: "PENDING", failureReason: null, retryable: false },
  });
  try {
    const report = await getDashboardReport(
      { businessId: business.id, branchId: branch.id, userId: input.ownerUserId },
      { from: period.from, to: new Date(period.to.getTime() - 1) },
    );
    const html = renderOperationalReportEmail({
      businessName: business.name, branchName: branch.name, currencyCode: business.currencyCode,
      periodLabel: period.label, businessLogoUrl: business.logoUrl, address: business.address,
      phone: business.phone, email: business.email, website: business.website,
      primaryColor: business.receiptPrimaryColor, accentColor: business.receiptAccentColor,
      backgroundColor: business.receiptBackgroundColor, textColor: business.receiptTextColor, report,
    });
    const result = await sendEmail({
      to: recipient.email,
      subject: business.name + " — " + branch.name + " operational report (" + period.label + ")",
      html, fromName: business.name, replyTo: business.email,
      idempotencyKey: "operational-report:" + delivery.id, feature: "report",
    });
    await prisma.operationalReportDelivery.update({
      where: { id: delivery.id },
      data: { status: "SUBMITTED", providerMessageId: result.id, sentAt: new Date(), failureReason: null, retryable: false },
    });
    await recordAuditEvent({
      action: "operational_report.delivery_submitted", entityType: "OperationalReportDelivery",
      entityId: delivery.id, businessId: business.id, actorUserId: input.actorUserId ?? null,
      correlationId: null, metadata: { branchId: branch.id, recipientId: recipient.id, periodType, channel: "EMAIL" },
    });
    return "SUBMITTED" as const;
  } catch (error) {
    const retryable = error instanceof EmailDeliveryError ? error.retryable : true;
    await prisma.operationalReportDelivery.update({
      where: { id: delivery.id },
      data: { status: "FAILED", failureReason: "Operational report delivery failed.", retryable },
    });
    logger.warn({ businessId: business.id, branchId: branch.id, periodType, errorType: error instanceof Error ? error.name : typeof error },
      "Operational report email delivery failed.");
    return "FAILED" as const;
  }
}

async function sendOneWhatsApp(input: {
  business: ReportBusiness;
  branch: { id: string; name: string };
  recipient: { id: string; phone: string; consentRecorded: boolean };
  ownerUserId: string;
  periodType: PeriodType;
  period: ReportPeriod;
  templateName: string | null;
  templateLanguage: string | null;
  actorUserId?: string | null;
}) {
  const { business, branch, recipient, periodType, period } = input;
  const unique = {
    businessId: business.id, branchId: branch.id, recipientId: recipient.id,
    periodType, periodStart: period.from, periodEnd: period.to, channel: "WHATSAPP" as const,
  };
  const existing = await prisma.operationalReportDelivery.findUnique({
    where: { businessId_branchId_recipientId_periodType_periodStart_periodEnd_channel: unique },
  });
  if (isOperationalReportDeliveryComplete(existing)) return "SKIPPED" as const;
  const delivery = await prisma.operationalReportDelivery.upsert({
    where: { businessId_branchId_recipientId_periodType_periodStart_periodEnd_channel: unique },
    create: { ...unique, destination: recipient.phone, status: "PENDING" },
    update: { destination: recipient.phone },
  });
  await prisma.operationalReportDelivery.update({
    where: { id: delivery.id },
    data: { attemptCount: { increment: 1 }, lastAttemptAt: new Date(), status: "PENDING", failureReason: null, retryable: false },
  });
  try {
    const report = await getDashboardReport(
      { businessId: business.id, branchId: branch.id, userId: input.ownerUserId },
      { from: period.from, to: new Date(period.to.getTime() - 1) },
    );
    let logo: Buffer | null = null;
    try { logo = await readBusinessLogo(business.id); } catch { /* Logo is optional. */ }
    const image = await renderOperationalReportImage({
      businessName: business.name, branchName: branch.name, periodLabel: period.label,
      currencyCode: business.currencyCode, address: business.address, phone: business.phone,
      email: business.email, website: business.website, logo, report,
    });
    const result = await sendStaffReportWhatsApp({
      businessId: business.id,
      phone: recipient.phone,
      templateName: input.templateName,
      language: input.templateLanguage,
      variables: [
        business.name,
        "Operational Report · " + branch.name,
        period.label,
        "Order completion: " + report.orders.completionRate.toFixed(1) + "% · Net payments: " + report.payments.netReceived.toLocaleString("en-NG") + " " + business.currencyCode,
      ],
      image,
      consentRecorded: recipient.consentRecorded,
    });
    await prisma.operationalReportDelivery.update({
      where: { id: delivery.id },
      data: { status: "SENT", providerMessageId: result.providerMessageId, sentAt: new Date(), failureReason: null, retryable: false },
    });
    await recordAuditEvent({
      action: "operational_report.delivery_submitted", entityType: "OperationalReportDelivery",
      entityId: delivery.id, businessId: business.id, actorUserId: input.actorUserId ?? null,
      correlationId: null, metadata: { branchId: branch.id, recipientId: recipient.id, periodType, channel: "WHATSAPP" },
    });
    return "SUBMITTED" as const;
  } catch (error) {
    await prisma.operationalReportDelivery.update({
      where: { id: delivery.id },
      data: { status: "FAILED", failureReason: "Operational report WhatsApp delivery failed.", retryable: true },
    });
    logger.warn({ businessId: business.id, branchId: branch.id, periodType, errorType: error instanceof Error ? error.name : typeof error },
      "Operational report WhatsApp delivery failed.");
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
        enabled: true, dailyEnabled: true, dailyHour: true, dailyMinute: true, dailyEmailEnabled: true, dailyWhatsappEnabled: true,
        monthlyEnabled: true, monthlyDayOfMonth: true, monthlyHour: true, monthlyMinute: true, monthlyEmailEnabled: true, monthlyWhatsappEnabled: true,
        annualEnabled: true, annualMonth: true, annualDayOfMonth: true, annualHour: true, annualMinute: true, annualEmailEnabled: true, annualWhatsappEnabled: true,
      } },
      branches: { where: { isActive: true }, select: { id: true, name: true } },
      users: { where: { isActive: true, securityRole: "BUSINESS_OWNER" }, select: { id: true }, take: 1 },
      financialStatementRecipients: {
        where: { enabled: true, user: { isActive: true } },
        select: { id: true, whatsappNumber: true, whatsappOptInAt: true, whatsappOptInSource: true, user: { select: { email: true } } },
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
  const [business, branch, recipients, connection] = await Promise.all([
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
      select: { id: true, whatsappNumber: true, whatsappOptInAt: true, whatsappOptInSource: true, user: { select: { email: true } } },
    }),
    prisma.whatsAppBusinessConnection.findUnique({
      where: { businessId: input.businessId },
      select: { status: true, staffReportTemplateName: true, staffReportTemplateLanguage: true },
    }),
  ]);
  if (!business || !branch) throw new Error("Business or branch could not be found.");
  const emailRecipients = recipients.filter((recipient) => recipient.user.email)
    .map((recipient) => ({ id: recipient.id, email: recipient.user.email! }));
  const whatsappRecipients = recipients.filter((recipient) =>
    recipient.whatsappNumber && recipient.whatsappOptInAt && recipient.whatsappOptInSource,
  ).map((recipient) => ({
    id: recipient.id,
    phone: recipient.whatsappNumber!,
    consentRecorded: Boolean(recipient.whatsappOptInAt && recipient.whatsappOptInSource),
  }));
  if (emailRecipients.length === 0 && whatsappRecipients.length === 0) {
    return { submitted: 0, failed: 0, skipped: 0, message: "No enabled email or consented WhatsApp recipients are configured under Finance." };
  }
  const period = {
    from: input.from,
    to: input.to,
    label: input.from.toLocaleDateString("en-NG") + " – " + new Date(input.to.getTime() - 1).toLocaleDateString("en-NG"),
  };
  const emailResults = await Promise.all(emailRecipients.map((recipient) => sendOne({
    business, branch, recipient, ownerUserId: input.userId, periodType: "CUSTOM", period, actorUserId: input.actorUserId,
  })));
  const whatsappResults = await Promise.all(whatsappRecipients.map((recipient) => sendOneWhatsApp({
    business, branch, recipient, ownerUserId: input.userId, periodType: "CUSTOM", period,
    templateName: connection?.status === "CONNECTED" ? connection.staffReportTemplateName : null,
    templateLanguage: connection?.status === "CONNECTED" ? connection.staffReportTemplateLanguage : null,
    actorUserId: input.actorUserId,
  })));
  const results = [...emailResults, ...whatsappResults];
  return {
    submitted: results.filter((result) => result === "SUBMITTED").length,
    failed: results.filter((result) => result === "FAILED").length,
    skipped: results.filter((result) => result === "SKIPPED").length,
    message: "Custom operational report delivery processed across configured, consented channels.",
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
    const recipients = business.financialStatementRecipients.map((recipient) => ({
      id: recipient.id,
      email: recipient.user.email,
      phone: recipient.whatsappNumber,
      consentRecorded: Boolean(recipient.whatsappOptInAt && recipient.whatsappOptInSource),
    }));
    const connection = await prisma.whatsAppBusinessConnection.findUnique({
      where: { businessId: business.id },
      select: { status: true, staffReportTemplateName: true, staffReportTemplateLanguage: true },
    });

    const types: PeriodType[] = [
      ...(config.dailyEnabled && isOperationalReportScheduleDue("DAILY", now, business.timezone, config) ? ["DAILY" as const] : []),
      ...(config.monthlyEnabled && isOperationalReportScheduleDue("MONTHLY", now, business.timezone, config) ? ["MONTHLY" as const] : []),
      ...(config.annualEnabled && isOperationalReportScheduleDue("ANNUAL", now, business.timezone, config) ? ["ANNUAL" as const] : []),
    ];
    for (const type of types) {
      const period = previousPeriod(type, now, business.timezone);
      const emailEnabled = type === "DAILY" ? config.dailyEmailEnabled : type === "MONTHLY" ? config.monthlyEmailEnabled : config.annualEmailEnabled;
      const whatsappEnabled = type === "DAILY" ? config.dailyWhatsappEnabled : type === "MONTHLY" ? config.monthlyWhatsappEnabled : config.annualWhatsappEnabled;
      for (const branch of business.branches) {
        for (const recipient of recipients) {
          if (emailEnabled && recipient.email) {
            await sendOne({ business, branch, recipient: { id: recipient.id, email: recipient.email }, ownerUserId, periodType: type, period });
          }
          if (whatsappEnabled && recipient.phone && recipient.consentRecorded) {
            await sendOneWhatsApp({
              business, branch, recipient: { id: recipient.id, phone: recipient.phone, consentRecorded: recipient.consentRecorded },
              ownerUserId, periodType: type, period,
              templateName: connection?.status === "CONNECTED" ? connection.staffReportTemplateName : null,
              templateLanguage: connection?.status === "CONNECTED" ? connection.staffReportTemplateLanguage : null,
            });
          }
        }
      }
    }
  }
  return { businessesScanned: businesses.length };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let schedulerRunInProgress = false;

export function startOperationalReportScheduler() {
  if (schedulerTimer) return;
  const run = () => {
    if (schedulerRunInProgress) return;
    schedulerRunInProgress = true;
    void processScheduledOperationalReports()
      .catch((error) => {
        logger.error({ errorType: error instanceof Error ? error.name : typeof error }, "Operational report scheduler failed.");
      })
      .finally(() => {
        schedulerRunInProgress = false;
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
