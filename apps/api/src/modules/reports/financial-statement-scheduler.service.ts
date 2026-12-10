import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { EmailDeliveryError, sendEmail } from "../email/email.service.js";
import { generateBusinessFinancialStatement } from "./business-financial-statement.persistence.service.js";
import { renderFinancialStatementEmail } from "./templates/financial-statement-email.js";
import { logger } from "../../lib/logger.js";
import { getPlatformConfig } from "../platform/platform-config.service.js";
import { readBusinessLogo } from "../businesses/business-branding.storage.js";

type BusinessForScheduler = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  website: string | null;
  address: string | null;
  logoUrl: string | null;
  receiptPrimaryColor: string | null;
  receiptAccentColor: string | null;
  receiptBackgroundColor: string | null;
  receiptTextColor: string | null;
  timezone: string;
  currencyCode: string;
  financialStatementConfig: {
    id: string;
    businessId: string;
    enabled: boolean;
    dayOfMonth: number;
    hour: number;
    minute: number;
    emailEnabled: boolean;
    whatsappEnabled: boolean;
    dailyEnabled: boolean;
    dailyHour: number;
    dailyMinute: number;
    dailyEmailEnabled: boolean;
    dailyWhatsappEnabled: boolean;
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

type PeriodType = "daily" | "monthly" | "annual";
type DeliveryChannel = "EMAIL" | "WHATSAPP";

const MAX_DELIVERY_ATTEMPTS = 5;
const DELIVERY_RETRY_INTERVAL_MS = 15 * 60 * 1000;
// Staff statements must not use the customer receipt workflow without an approved statement template.
const FINANCIAL_STATEMENT_WHATSAPP_ENABLED = false;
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

function previousDayRange(now: Date, timezone: string) {
  const current = localParts(now, timezone);
  const currentDayStart = zonedMidnightUtc(current.year, current.month, timezone, current.day);
  const previousLocalDate = new Date(Date.UTC(current.year, current.month - 1, current.day - 1));
  const previousYear = previousLocalDate.getUTCFullYear();
  const previousMonth = previousLocalDate.getUTCMonth() + 1;
  const previousDay = previousLocalDate.getUTCDate();
  const previousDayStart = zonedMidnightUtc(previousYear, previousMonth, timezone, previousDay);
  return {
    from: previousDayStart,
    to: currentDayStart,
    year: previousYear,
    month: previousMonth,
    day: previousDay,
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

function dayLabel(year: number, month: number, day: number) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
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
    dailyEnabled: false,
    dailyHour: 8,
    dailyMinute: 0,
    dailyEmailEnabled: true,
    dailyWhatsappEnabled: false,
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

function isDailyDue(now: Date, business: BusinessForScheduler) {
  const config = business.financialStatementConfig ?? defaultConfig(business.id);
  if (!config.dailyEnabled) return false;
  return isTimeDue(localParts(now, business.timezone), config.dailyHour, config.dailyMinute);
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
    businessLogoUrl: string | null;
    businessAddress: string | null;
    businessPhone: string | null;
    businessEmail: string | null;
    businessWebsite: string | null;
    brandPrimaryColor: string | null;
    brandAccentColor: string | null;
    brandBackgroundColor: string | null;
    brandTextColor: string | null;
    periodTitle: string;
    periodLabel: string;
    currencyCode: string;
    report: Awaited<ReturnType<typeof generateBusinessFinancialStatement>>["report"];
  },
) {
  if (channel !== "EMAIL") {
    throw new Error("WhatsApp financial-statement delivery is unavailable until an approved staff statement-template workflow is implemented.");
  }
  const delivery = await prisma.financialStatementDelivery.upsert({
    where: {
      statementId_recipientId_channel: { statementId, recipientId, channel },
    },
    create: { statementId, recipientId, channel, destination, status: "PENDING" },
    update: { destination },
  });

  if (delivery.status === "SENT" || delivery.status === "SUBMITTED") return;
  if (delivery.status === "FAILED" && !delivery.retryable) return;
  if (delivery.attemptCount >= MAX_DELIVERY_ATTEMPTS) return;
  if (
    delivery.status === "FAILED" &&
    delivery.lastAttemptAt &&
    Date.now() - delivery.lastAttemptAt.getTime() < DELIVERY_RETRY_INTERVAL_MS
  ) return;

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
    const subject = input.businessName + " — " + input.periodTitle +
      " Financial Statement — " + input.periodLabel;
    const logoBuffer = await readBusinessLogo(businessId);
    const logoContentId = logoBuffer ? "business-logo" : null;
    const result = await sendEmail({
      to: destination,
      subject,
      html: renderFinancialStatementEmail({
        ...input,
        businessLogoContentId: logoContentId,
      }),
      ...(logoBuffer ? {
        attachments: [{
          filename: "business-logo.png",
          content: logoBuffer,
          contentType: "image/png",
          contentId: logoContentId!,
        }],
      } : {}),
      fromName: input.businessName,
      replyTo: input.businessEmail,
      feature: "statement",
      idempotencyKey: "financial-statement:" + businessId + ":" +
        statementId + ":" + recipientId + ":" + channel,
    });

    await prisma.financialStatementDelivery.update({
      where: { id: delivery.id },
      data: {
        status: channel === "EMAIL" ? "SUBMITTED" : "SENT",
        providerMessageId: result.id,
        sentAt: new Date(),
        failureReason: null,
        retryable: false,
      },
    });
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

  const input = {
    businessName: business.name,
    businessLogoUrl: business.logoUrl,
    businessAddress: business.address,
    businessPhone: business.phone,
    businessEmail: business.email,
    businessWebsite: business.website,
    brandPrimaryColor: business.receiptPrimaryColor,
    brandAccentColor: business.receiptAccentColor,
    brandBackgroundColor: business.receiptBackgroundColor,
    brandTextColor: business.receiptTextColor,
    periodTitle: period.title,
    periodLabel: period.label,
    currencyCode: business.currencyCode,
    report,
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
      FINANCIAL_STATEMENT_WHATSAPP_ENABLED &&
      platformConfig.whatsappMessagingEnabled &&
      period.whatsappEnabled &&
      recipient.whatsappNumber &&
      recipient.whatsappOptInAt &&
      recipient.whatsappOptInSource
    ) {
      try {
        await deliverOne(business.id, statement.id, recipient.id, "WHATSAPP", recipient.whatsappNumber, input);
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

async function loadBusinesses(): Promise<BusinessForScheduler[]> {
  return prisma.business.findMany({
    where: { isActive: true },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      website: true,
      address: true,
      logoUrl: true,
      receiptPrimaryColor: true,
      receiptAccentColor: true,
      receiptBackgroundColor: true,
      receiptTextColor: true,
      timezone: true,
      currencyCode: true,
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
          dailyEnabled: true,
          dailyHour: true,
          dailyMinute: true,
          dailyEmailEnabled: true,
          dailyWhatsappEnabled: true,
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
  if (type === "daily") {
    const range = previousDayRange(now, business.timezone);
    return {
      type,
      title: "Daily",
      due: isDailyDue(now, business),
      from: range.from,
      to: range.to,
      label: dayLabel(range.year, range.month, range.day),
      emailEnabled: config.dailyEmailEnabled,
      whatsappEnabled: config.dailyWhatsappEnabled,
    };
  }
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

export async function processDailyFinancialStatements(now = new Date()) {
  return processSinglePeriod("daily", now);
}

export async function processAnnualFinancialStatements(now = new Date()) {
  return processSinglePeriod("annual", now);
}

export async function processScheduledFinancialStatements(now = new Date()) {
  const platformConfig = await getPlatformConfig();
  if (!platformConfig.automatedNotificationsEnabled) return { businessesScanned: 0 };
  const businesses = await loadBusinesses();
  // Financial statements are scheduled monthly and annually only. Daily
  // operational reporting is handled by the operational reports workflow.
  await processPeriodForBusinesses("monthly", now, businesses, platformConfig);
  await processPeriodForBusinesses("annual", now, businesses, platformConfig);
  return { businessesScanned: businesses.length };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

export function startFinancialStatementScheduler() {
  if (schedulerTimer) return;
  const run = () => {
    void processScheduledFinancialStatements().catch((error) => {
      logger.error({ errorType: safeErrorType(error) }, "Financial statement scheduler failed");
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
