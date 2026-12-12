import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { EmailDeliveryError, sendEmail } from "../email/email.service.js";
import { generateBusinessFinancialStatement } from "./business-financial-statement.persistence.service.js";
import { renderFinancialStatementEmail } from "./templates/financial-statement-email.js";
import { logger } from "../../lib/logger.js";
import { getPlatformConfig } from "../platform/platform-config.service.js";
import { readBusinessLogo } from "../businesses/business-branding.storage.js";
import { renderFinancialStatementImage } from "./templates/financial-statement-image.js";
import { sendStaffReportWhatsApp } from "./staff-report-whatsapp-delivery.service.js";

type BusinessForScheduler = {
  id: string;
  name: string;
  email: string | null;
  timezone: string;
  currencyCode: string;
  address: string | null;
  phone: string | null;
  website: string | null;
  receiptPrimaryColor: string | null;
  receiptAccentColor: string | null;
  financialStatementConfig: {
    id: string;
    businessId: string;
    enabled: boolean;
    dayOfMonth: number;
    hour: number;
    minute: number;
    emailEnabled: boolean;
    whatsappEnabled: boolean;
    annualEnabled: boolean;
    annualMonth: number;
    annualDayOfMonth: number;
    annualHour: number;
    annualMinute: number;
    annualEmailEnabled: boolean;
    annualWhatsappEnabled: boolean;
  } | null;
};

type LocalDateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

type PeriodType = "monthly" | "annual";
type DeliveryChannel = "EMAIL" | "WHATSAPP";

const MAX_DELIVERY_ATTEMPTS = 5;
const DELIVERY_RETRY_INTERVAL_MS = 15 * 60 * 1000;
const SAFE_DELIVERY_FAILURE_REASON = "Delivery failed; retry may be attempted.";

function safeErrorType(error: unknown) {
  if (!(error instanceof Error)) return "NonErrorThrow";
  return error.constructor === Error ? "Error" : "TypedError";
}

function localParts(date: Date, timezone: string): LocalDateParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => {
    const value = parts.find((part) => part.type === type)?.value;
    if (!value) throw new Error("Unable to determine " + type + " in " + timezone);
    return Number(value);
  };
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

function timezoneOffsetMs(date: Date, timezone: string) {
  const parts = localParts(date, timezone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return asUtc - date.getTime();
}

function zonedMidnightUtc(year: number, month: number, timezone: string, day = 1) {
  const utcMidnight = Date.UTC(year, month - 1, day);
  let guess = new Date(utcMidnight);
  for (let i = 0; i < 3; i += 1) {
    guess = new Date(utcMidnight - timezoneOffsetMs(guess, timezone));
  }
  return guess;
}

function previousMonthRange(now: Date, timezone: string) {
  const current = localParts(now, timezone);
  const currentMonthStart = zonedMidnightUtc(current.year, current.month, timezone);
  const previousMonthYear = current.month === 1 ? current.year - 1 : current.year;
  const previousMonth = current.month === 1 ? 12 : current.month - 1;
  const previousMonthStart = zonedMidnightUtc(previousMonthYear, previousMonth, timezone);
  return {
    from: previousMonthStart,
    to: currentMonthStart,
    year: previousMonthYear,
    month: previousMonth,
  };
}

function previousYearRange(now: Date, timezone: string) {
  const current = localParts(now, timezone);
  const currentYearStart = zonedMidnightUtc(current.year, 1, timezone);
  const previousYear = current.year - 1;
  const previousYearStart = zonedMidnightUtc(previousYear, 1, timezone);
  return {
    from: previousYearStart,
    to: currentYearStart,
    year: previousYear,
  };
}

function monthLabel(year: number, month: number) {
  return new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function defaultConfig(businessId: string) {
  return {
    id: "",
    businessId,
    enabled: true,
    dayOfMonth: 1,
    hour: 8,
    minute: 0,
    emailEnabled: true,
    whatsappEnabled: false,
    annualEnabled: false,
    annualMonth: 1,
    annualDayOfMonth: 1,
    annualHour: 8,
    annualMinute: 0,
    annualEmailEnabled: true,
    annualWhatsappEnabled: false,
  };
}

function isTimeDue(current: LocalDateParts, hour: number, minute: number) {
  return current.hour > hour || (current.hour === hour && current.minute >= minute);
}

function isMonthlyDue(now: Date, business: BusinessForScheduler) {
  const config = business.financialStatementConfig ?? defaultConfig(business.id);
  if (!config.enabled) return false;
  const current = localParts(now, business.timezone);
  if (current.day < config.dayOfMonth) return false;
  return current.day > config.dayOfMonth || isTimeDue(current, config.hour, config.minute);
}

function isAnnualDue(now: Date, business: BusinessForScheduler) {
  const config = business.financialStatementConfig ?? defaultConfig(business.id);
  if (!config.annualEnabled) return false;
  const current = localParts(now, business.timezone);
  if (current.month < config.annualMonth) return false;
  if (current.month > config.annualMonth) return true;
  if (current.day < config.annualDayOfMonth) return false;
  return current.day > config.annualDayOfMonth ||
    isTimeDue(current, config.annualHour, config.annualMinute);
}

async function ensureOwnerRecipients(businessId: string) {
  const owners = await prisma.user.findMany({
    where: { businessId, securityRole: "BUSINESS_OWNER", isActive: true },
    select: { id: true, email: true, fullName: true },
  });
  for (const owner of owners) {
    await prisma.financialStatementRecipient.upsert({
      where: { businessId_userId: { businessId, userId: owner.id } },
      create: { businessId, userId: owner.id, enabled: true },
      update: { enabled: true },
    });
  }
  return owners;
}

async function deliverOne(
  businessId: string,
  statementId: string,
  recipientId: string,
  channel: DeliveryChannel,
  destination: string,
  input: {
    businessName: string;
    businessEmail: string | null;
    periodTitle: string;
    periodLabel: string;
    currencyCode: string;
    report: Awaited<ReturnType<typeof generateBusinessFinancialStatement>>["report"];
    businessAddress?: string | null;
    businessPhone?: string | null;
    businessWebsite?: string | null;
    logo?: Buffer | null;
    whatsappImage?: Buffer | null;
    staffReportTemplateName?: string | null;
    staffReportTemplateLanguage?: string | null;
  },
  consentRecorded = false,
) {
  const delivery = await prisma.financialStatementDelivery.upsert({
    where: {
      statementId_recipientId_channel: { statementId, recipientId, channel },
    },
    create: { statementId, recipientId, channel, destination, status: "PENDING" },
    update: { destination },
  });

  if (delivery.status === "SENT" || delivery.status === "SUBMITTED") return false;
  if (
    delivery.status === "PENDING" &&
    delivery.lastAttemptAt &&
    Date.now() - delivery.lastAttemptAt.getTime() < DELIVERY_RETRY_INTERVAL_MS
  ) return false;
  if (delivery.status === "FAILED" && !delivery.retryable) return false;
  if (delivery.attemptCount >= MAX_DELIVERY_ATTEMPTS) return false;
  if (
    delivery.status === "FAILED" &&
    delivery.lastAttemptAt &&
    Date.now() - delivery.lastAttemptAt.getTime() < DELIVERY_RETRY_INTERVAL_MS
  ) return false;

  await prisma.financialStatementDelivery.update({
    where: { id: delivery.id },
    data: {
      status: "PENDING",
      attemptCount: { increment: 1 },
      lastAttemptAt: new Date(),
      failureReason: null,
    },
  });

  try {
    let providerMessageId: string;
    if (channel === "EMAIL") {
      const subject = input.businessName + " — " + input.periodTitle +
        " Financial Statement — " + input.periodLabel;
      const result = await sendEmail({
        to: destination,
        subject,
        html: renderFinancialStatementEmail(input),
        ...(input.logo ? { attachments: [{ filename: "business-logo.png", content: input.logo, contentType: "image/png", contentId: "business-logo" }] } : {}),
        fromName: input.businessName,
        replyTo: input.businessEmail,
        feature: "statement",
        idempotencyKey: "financial-statement:" + businessId + ":" +
          statementId + ":" + recipientId + ":" + channel,
      });
      providerMessageId = result.id;
    } else {
      if (!input.whatsappImage) throw new Error("The financial statement WhatsApp image could not be prepared.");
      const result = await sendStaffReportWhatsApp({
        businessId,
        phone: destination,
        templateName: input.staffReportTemplateName ?? null,
        language: input.staffReportTemplateLanguage ?? null,
        variables: [
          input.businessName,
          input.periodTitle + " Financial Statement",
          input.periodLabel,
          input.report.profitOrLoss.type + ": " + Math.abs(input.report.profitOrLoss.amount).toLocaleString("en-NG") + " " + input.currencyCode,
        ],
        image: input.whatsappImage,
        consentRecorded,
      });
      providerMessageId = result.providerMessageId;
    }

    await prisma.financialStatementDelivery.update({
      where: { id: delivery.id },
      data: {
        status: channel === "EMAIL" ? "SUBMITTED" : "SENT",
        providerMessageId,
        sentAt: new Date(),
        failureReason: null,
        retryable: false,
      },
    });
    return true;
  } catch (error) {
    await prisma.financialStatementDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "FAILED",
        failureReason: SAFE_DELIVERY_FAILURE_REASON,
        retryable: channel !== "EMAIL" ||
          (error instanceof EmailDeliveryError && error.retryable),
      },
    });
    throw error;
  }
}

async function processBusinessPeriod(
  business: BusinessForScheduler,
  platformConfig: Awaited<ReturnType<typeof getPlatformConfig>>,
  period: {
    type: PeriodType;
    title: string;
    due: boolean;
    from: Date;
    to: Date;
    label: string;
    emailEnabled: boolean;
    whatsappEnabled: boolean;
  },
) {
  if (!platformConfig.automatedNotificationsEnabled || !period.due) return;

  const { statement, report } = await generateBusinessFinancialStatement({
    businessId: business.id,
    from: period.from,
    to: period.to,
  });

  await ensureOwnerRecipients(business.id);
  const recipients = await prisma.financialStatementRecipient.findMany({
    where: { businessId: business.id, enabled: true, user: { isActive: true } },
    select: {
      id: true,
      whatsappNumber: true,
      whatsappOptInAt: true,
      whatsappOptInSource: true,
      user: {
        select: { id: true, email: true, fullName: true, role: true, isActive: true },
      },
    },
  });

  const connection = await prisma.whatsAppBusinessConnection.findUnique({
    where: { businessId: business.id },
    select: { status: true, staffReportTemplateName: true, staffReportTemplateLanguage: true },
  });
  const staffTemplateReady = connection?.status === "CONNECTED" &&
    Boolean(connection.staffReportTemplateName && connection.staffReportTemplateLanguage);
  let logo: Buffer | null = null;
  if (period.emailEnabled || (period.whatsappEnabled && platformConfig.whatsappMessagingEnabled && staffTemplateReady)) {
    try { logo = await readBusinessLogo(business.id); } catch { /* Logo is optional for report delivery. */ }
  }
  let whatsappImage: Buffer | null = null;
  if (period.whatsappEnabled && platformConfig.whatsappMessagingEnabled && staffTemplateReady) {
    whatsappImage = await renderFinancialStatementImage({
      businessName: business.name,
      periodTitle: period.title,
      periodLabel: period.label,
      currencyCode: business.currencyCode,
      report,
      address: business.address,
      phone: business.phone,
      email: business.email,
      website: business.website,
      logo,
      primaryColor: business.receiptPrimaryColor,
      accentColor: business.receiptAccentColor,
    });
  }
  const input = {
    businessName: business.name,
    businessEmail: business.email,
    periodTitle: period.title,
    periodLabel: period.label,
    currencyCode: business.currencyCode,
    report,
    businessAddress: business.address,
    businessPhone: business.phone,
    businessWebsite: business.website,
    logo,
    whatsappImage,
    staffReportTemplateName: connection?.staffReportTemplateName ?? null,
    staffReportTemplateLanguage: connection?.staffReportTemplateLanguage ?? null,
  };

  for (const recipient of recipients) {
    if (period.emailEnabled && recipient.user.email) {
      try {
        await deliverOne(business.id, statement.id, recipient.id, "EMAIL", recipient.user.email, input);
      } catch (error) {
        logger.error({
          errorType: safeErrorType(error),
          channel: "EMAIL",
          businessId: business.id,
          recipientId: recipient.id,
        }, "Financial statement delivery failed");
      }
    }

    if (
      platformConfig.whatsappMessagingEnabled &&
      period.whatsappEnabled &&
      recipient.whatsappNumber &&
      recipient.whatsappOptInAt &&
      recipient.whatsappOptInSource
    ) {
      try {
        await deliverOne(business.id, statement.id, recipient.id, "WHATSAPP", recipient.whatsappNumber, input, true);
      } catch (error) {
        logger.error({
          errorType: safeErrorType(error),
          channel: "WHATSAPP",
          businessId: business.id,
          recipientId: recipient.id,
        }, "Financial statement delivery failed");
      }
    }
  }

  await recordAuditEvent({
    action: "financial_statement." + period.type + ".processed",
    entityType: "FinancialStatement",
    entityId: statement.id,
    businessId: business.id,
    actorUserId: null,
    correlationId: null,
    metadata: {
      periodStart: period.from.toISOString(),
      periodEnd: period.to.toISOString(),
      periodLabel: period.label,
    },
  });
}

function parseLocalDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error("Choose a valid reporting date.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) throw new Error("Choose a valid reporting date.");
  return { year, month, day };
}

export async function sendCustomFinancialStatementNow(input: { businessId: string; from: string; to: string; actorUserId: string; correlationId: string | null }) {
  const business = await prisma.business.findUnique({ where: { id: input.businessId }, select: { id: true, name: true, email: true, phone: true, address: true, website: true, timezone: true, currencyCode: true, receiptPrimaryColor: true, receiptAccentColor: true } });
  if (!business) throw new Error("Business not found");
  if (input.from > input.to) throw new Error("The statement start date must be before or equal to the end date.");
  const start = parseLocalDate(input.from);
  const finish = parseLocalDate(input.to);
  const from = zonedMidnightUtc(start.year, start.month, business.timezone, start.day);
  const dayAfter = new Date(Date.UTC(finish.year, finish.month - 1, finish.day + 1));
  const to = zonedMidnightUtc(dayAfter.getUTCFullYear(), dayAfter.getUTCMonth() + 1, business.timezone, dayAfter.getUTCDate());
  const generated = await generateBusinessFinancialStatement({ businessId: business.id, from, to });
  await ensureOwnerRecipients(business.id);
  const [recipients, connection, platformConfig] = await Promise.all([
    prisma.financialStatementRecipient.findMany({
      where: { businessId: business.id, enabled: true, user: { isActive: true } },
      select: {
        id: true, whatsappNumber: true, whatsappOptInAt: true, whatsappOptInSource: true,
        user: { select: { id: true, email: true, isActive: true } },
      },
    }),
    prisma.whatsAppBusinessConnection.findUnique({
      where: { businessId: business.id },
      select: { status: true, staffReportTemplateName: true, staffReportTemplateLanguage: true },
    }),
    getPlatformConfig(),
  ]);
  const logo = await readBusinessLogo(business.id).catch(() => null);
  const staffTemplateReady = connection?.status === "CONNECTED" &&
    Boolean(connection.staffReportTemplateName && connection.staffReportTemplateLanguage);
  const whatsappImage = platformConfig.whatsappMessagingEnabled && staffTemplateReady
    ? await renderFinancialStatementImage({
        businessName: business.name, periodTitle: "Custom-period", periodLabel: input.from + " to " + input.to,
        currencyCode: business.currencyCode, report: generated.report, address: business.address,
        phone: business.phone, email: business.email, website: business.website, logo,
        primaryColor: business.receiptPrimaryColor,
        accentColor: business.receiptAccentColor,
      })
    : null;
  const deliveryInput = {
    businessName: business.name, businessEmail: business.email, businessAddress: business.address,
    businessPhone: business.phone, businessWebsite: business.website, logo,
    periodTitle: "Custom-period", periodLabel: input.from + " to " + input.to,
    currencyCode: business.currencyCode, report: generated.report, whatsappImage,
    staffReportTemplateName: connection?.staffReportTemplateName ?? null,
    staffReportTemplateLanguage: connection?.staffReportTemplateLanguage ?? null,
  };
  let submitted = 0;
  let failed = 0;
  for (const recipient of recipients) {
    if (recipient.user.isActive && recipient.user.email) {
      try { if (await deliverOne(business.id, generated.statement.id, recipient.id, "EMAIL", recipient.user.email, deliveryInput)) submitted += 1; }
      catch { failed += 1; }
    }
    if (recipient.whatsappNumber && recipient.whatsappOptInAt && recipient.whatsappOptInSource && platformConfig.whatsappMessagingEnabled && staffTemplateReady) {
      try { if (await deliverOne(business.id, generated.statement.id, recipient.id, "WHATSAPP", recipient.whatsappNumber, deliveryInput, true)) submitted += 1; }
      catch { failed += 1; }
    }
  }
  await recordAuditEvent({
    action: "financial_statement.custom_period.delivery_requested", entityType: "FinancialStatement",
    entityId: generated.statement.id, businessId: business.id, actorUserId: input.actorUserId,
    correlationId: input.correlationId,
    metadata: { from: input.from, to: input.to, recipients: recipients.length, submitted, failed, channel: "EMAIL_AND_WHATSAPP" },
  });
  return { statementId: generated.statement.id, recipients: recipients.length, submitted, failed };
}
async function loadBusinesses(): Promise<BusinessForScheduler[]> {
  return prisma.business.findMany({
    where: { isActive: true },
    select: {
      id: true,
      name: true,
      email: true,
      timezone: true,
      currencyCode: true,
      address: true,
      phone: true,
      website: true,
      receiptPrimaryColor: true,
      receiptAccentColor: true,
      financialStatementConfig: {
        select: {
          id: true,
          businessId: true,
          enabled: true,
          dayOfMonth: true,
          hour: true,
          minute: true,
          emailEnabled: true,
          whatsappEnabled: true,
          annualEnabled: true,
          annualMonth: true,
          annualDayOfMonth: true,
          annualHour: true,
          annualMinute: true,
          annualEmailEnabled: true,
          annualWhatsappEnabled: true,
        },
      },
    },
  });
}

function periodForBusiness(type: PeriodType, now: Date, business: BusinessForScheduler) {
  const config = business.financialStatementConfig ?? defaultConfig(business.id);
  if (type === "annual") {
    const range = previousYearRange(now, business.timezone);
    return {
      type,
      title: "Annual",
      due: isAnnualDue(now, business),
      from: range.from,
      to: range.to,
      label: String(range.year),
      emailEnabled: config.annualEmailEnabled,
      whatsappEnabled: config.annualWhatsappEnabled,
    };
  }
  const range = previousMonthRange(now, business.timezone);
  return {
    type,
    title: "Monthly",
    due: isMonthlyDue(now, business),
    from: range.from,
    to: range.to,
    label: monthLabel(range.year, range.month),
    emailEnabled: config.emailEnabled,
    whatsappEnabled: config.whatsappEnabled,
  };
}

async function processPeriodForBusinesses(
  type: PeriodType,
  now: Date,
  businesses: BusinessForScheduler[],
  platformConfig: Awaited<ReturnType<typeof getPlatformConfig>>,
) {
  for (const business of businesses) {
    try {
      await processBusinessPeriod(business, platformConfig, periodForBusiness(type, now, business));
    } catch (error) {
      const context = {
        errorType: safeErrorType(error),
        businessId: business.id,
        ...(type === "monthly" ? {} : { periodType: type }),
      };
      const message = type === "monthly"
        ? "Monthly financial statement processing failed"
        : type.charAt(0).toUpperCase() + type.slice(1) + " financial statement processing failed";
      logger.error(context, message);
    }
  }
}

async function processSinglePeriod(type: PeriodType, now: Date) {
  const platformConfig = await getPlatformConfig();
  if (!platformConfig.automatedNotificationsEnabled) return { businessesScanned: 0 };
  const businesses = await loadBusinesses();
  await processPeriodForBusinesses(type, now, businesses, platformConfig);
  return { businessesScanned: businesses.length };
}

export async function processMonthlyFinancialStatements(now = new Date()) {
  return processSinglePeriod("monthly", now);
}

export async function processDailyFinancialStatements(_now = new Date()) {
  // Financial statements are monthly, annual or manually generated for a
  // custom period. Daily operational reporting belongs to the Reports module.
  return { businessesScanned: 0 };
}

export async function processAnnualFinancialStatements(now = new Date()) {
  return processSinglePeriod("annual", now);
}

export async function processScheduledFinancialStatements(now = new Date()) {
  const platformConfig = await getPlatformConfig();
  if (!platformConfig.automatedNotificationsEnabled) return { businessesScanned: 0 };
  const businesses = await loadBusinesses();
  await processPeriodForBusinesses("monthly", now, businesses, platformConfig);
  await processPeriodForBusinesses("annual", now, businesses, platformConfig);
  return { businessesScanned: businesses.length };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let schedulerRunInProgress = false;

export function startFinancialStatementScheduler() {
  if (schedulerTimer) return;
  const run = () => {
    if (schedulerRunInProgress) return;
    schedulerRunInProgress = true;
    void processScheduledFinancialStatements()
      .catch((error) => {
        logger.error({ errorType: safeErrorType(error) }, "Financial statement scheduler failed");
      })
      .finally(() => {
        schedulerRunInProgress = false;
      });
  };
  schedulerTimer = setInterval(run, 60_000);
  schedulerTimer.unref?.();
  run();
  logger.info("Monthly and annual financial statement scheduler started.");
}

export function stopFinancialStatementScheduler() {
  if (!schedulerTimer) return;
  clearInterval(schedulerTimer);
  schedulerTimer = null;
}
