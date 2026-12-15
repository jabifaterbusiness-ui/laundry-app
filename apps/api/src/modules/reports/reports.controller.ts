import type { Request, Response } from "express";
import { AppError } from "../../middleware/error-handler.js";
import { reportDateRangeSchema } from "./reports.validation.js";
import { getDashboardReport, getTodaysReport } from "./reports.service.js";
import { getFinancialStatement } from "./financial-statement.service.js";
import { getAnnualReport } from "./annual-report.service.js";
import { annualReportYearSchema, operationalReportEmailSchema, annualReportEmailSchema } from "./reports.validation.js";
import { sendEmail } from "../email/email.service.js";
import { getBusinessBranding } from "../businesses/businesses.service.js";
import { readBusinessLogo } from "../businesses/business-branding.storage.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { dateOnlyInTimeZone, normalizeReportDateRange } from "./report-date-range.js";

function requireBusinessId(req: Request): string {
  if (!req.user?.businessId) {
    throw new AppError(
      "This action requires an account scoped to a business",
      403,
    );
  }

  return req.user.businessId;
}

function requireBranchId(req: Request): string {
  if (!req.branchId) {
    throw new AppError(
      "A valid branch context is required",
      400,
    );
  }

  return req.branchId;
}

export async function dashboard(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const branchId = requireBranchId(req);
  const range = reportDateRangeSchema.parse(req.query);

  const report = await getDashboardReport(
    {
      businessId,
      branchId,
      userId: req.user!.id,
    },
    {
      ...(range.from !== undefined ? { from: range.from } : {}),
      ...(range.to !== undefined ? { to: range.to } : {}),
    },
  );

  res.status(200).json(report);
}


export async function todaysReport(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const branchId = requireBranchId(req);
  const report = await getTodaysReport({
    businessId,
    branchId,
    userId: req.user!.id,
  });

  res.status(200).json(report);
}

export async function collectionStatement(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const branchId = requireBranchId(req);
  const range = reportDateRangeSchema.parse(req.query);

  const report = await getDashboardReport(
    { businessId, branchId, userId: req.user!.id },
    {
      ...(range.from !== undefined ? { from: range.from } : {}),
      ...(range.to !== undefined ? { to: range.to } : {}),
    },
  );

  res.status(200).json({
    period: report.period,
    invoices: report.invoices,
    pickup: report.pickup,
    managementInsights: report.managementInsights,
  });
}

export async function financialStatement(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const branchId = requireBranchId(req);
  const range = reportDateRangeSchema.parse(req.query);

  if (!range.from || !range.to) {
    throw new AppError(
      "Both from and to dates are required for a financial statement",
      400,
    );
  }

  const report = await getFinancialStatement(
    {
      businessId,
      branchId,
    },
    {
      from: range.from,
      to: range.to,
    },
  );

  res.status(200).json(report);
}


export async function annualReport(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const branchId = requireBranchId(req);
  const { year } = annualReportYearSchema.parse(req.query);

  const report = await getAnnualReport({
    businessId,
    branchId,
    year,
  });

  res.status(200).json(report);
}

function escapeReportHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

function renderOperationalReportEmail(input: {
  title: string;
  period: string;
  business: Awaited<ReturnType<typeof getBusinessBranding>>;
  rows: Array<[string, string | number]>;
  hasLogo: boolean;
}) {
  const rows = input.rows.map(([label, value]) => {
    const emphasize = label === "TOTAL OUTSTANDING INVOICES" || label === "PROFIT" || label === "LOSS";
    const weight = emphasize ? "font-weight:800;" : "";
    return `<tr><td style="padding:10px;border-bottom:1px solid #e5e7eb;${weight}">${escapeReportHtml(label)}</td><td style="padding:10px;text-align:right;border-bottom:1px solid #e5e7eb;font-weight:600;${weight}">${escapeReportHtml(typeof value === "number" ? value.toLocaleString("en-NG") : value)}</td></tr>`;
  }).join("");
  const details = [input.business.address, input.business.phone, input.business.email, input.business.website]
    .filter((value): value is string => Boolean(value))
    .map(escapeReportHtml).join(" · ");
  return "<!doctype html><html><body style=\"margin:0;padding:24px;background:#f3f6fa;font-family:Arial,sans-serif;color:#172033\">" +
    "<main style=\"max-width:760px;margin:auto;background:#fff;border-radius:12px;padding:28px\">" +
    (input.hasLogo ? "<img src=\"cid:business-logo\" alt=\"Business logo\" style=\"max-width:180px;max-height:80px;object-fit:contain;margin-bottom:16px\" />" : "") +
    "<h1 style=\"margin:0 0 8px\">" + escapeReportHtml(input.business.name) + "</h1>" +
    "<p style=\"margin:0 0 22px;color:#667085\">" + details + "</p>" +
    "<h2 style=\"margin:0 0 6px\">" + escapeReportHtml(input.title) + "</h2>" +
    "<p style=\"margin:0 0 20px;color:#667085\">Reporting period: " + escapeReportHtml(input.period) + "</p>" +
    "<table style=\"width:100%;border-collapse:collapse\"><tbody>" + rows + "</tbody></table>" +
    "<p style=\"margin-top:24px;color:#667085;font-size:12px\">Generated by LaundryAngel. This report reflects the selected branch and reporting period.</p>" +
    "</main></body></html>";
}

async function deliverOperationalReportEmail(input: {
  req: Request;
  res: Response;
  businessId: string;
  recipientEmail: string;
  title: string;
  period: string;
  rows: Array<[string, string | number]>;
}) {
  const business = await getBusinessBranding(input.businessId);
  const logo = await readBusinessLogo(input.businessId).catch(() => null);
  const result = await sendEmail({
    to: input.recipientEmail,
    subject: business.name + " — " + input.title + " — " + input.period,
    html: renderOperationalReportEmail({
      title: input.title,
      period: input.period,
      business,
      rows: input.rows,
      hasLogo: Boolean(logo),
    }),
    ...(logo ? { attachments: [{ filename: "business-logo.png", content: logo, contentType: "image/png", contentId: "business-logo" }] } : {}),
    fromName: business.name,
    replyTo: business.email,
    feature: "report",
  });
  await recordAuditEvent({
    action: "operational_report.email.submitted",
    entityType: "OperationalReport",
    entityId: input.req.branchId ?? input.businessId,
    businessId: input.businessId,
    actorUserId: input.req.user!.id,
    correlationId: input.req.correlationId ?? null,
    metadata: { title: input.title, period: input.period, branchId: input.req.branchId ?? null, channel: "EMAIL" },
  });
  input.res.status(202).json({ status: "SUBMITTED", providerMessageId: result.id });
}

export async function emailOperationalReport(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const branchId = requireBranchId(req);
  const input = operationalReportEmailSchema.parse(req.body);
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: { timezone: true, createdAt: true },
  });
  if (!business) throw new AppError("Business not found", 404);
  const timeZone = business.timezone || "Africa/Lagos";
  const allTime = !input.from && !input.to;
  const fromValue = input.from ?? dateOnlyInTimeZone(business.createdAt, timeZone);
  const toValue = input.to ?? dateOnlyInTimeZone(new Date(), timeZone);
  const parsedRange = reportDateRangeSchema.parse({ from: fromValue, to: toValue });
  const range = normalizeReportDateRange(
    { from: parsedRange.from!, to: parsedRange.to! },
    { from: fromValue, to: toValue },
    timeZone,
  );
  if (!range.from || !range.to || range.from > range.to) {
    throw new AppError("The operational report date range is invalid", 422);
  }
  const report = await getDashboardReport(
    { businessId, branchId, userId: req.user!.id },
    { from: range.from, to: range.to },
  );
  const rows: Array<[string, string | number]> = [
    ["Drop-offs / received orders", report.orders.total],
    ["Total received-order value", report.orders.orderValue],
    ["Completed orders", report.orders.completed],
    ["Cancelled orders", report.orders.cancelled],
    ["Order completion rate", report.orders.completionRate.toFixed(1) + "%"],
    ["Total invoices", report.invoices.total],
    ["Total invoice value", report.invoices.totalAmount],
    ["Outstanding invoice balance", report.invoices.outstandingAmount],
    ["Collected against invoices", report.invoices.collectedAmount],
    ["Collection rate (%)", report.invoices.collectionRate],
    ["Payments received", report.payments.received],
    ["Customer account funding included", report.payments.accountCredits],
    ["Customer account applied to invoices", report.payments.accountApplied],
    ["Refunds paid", report.payments.refunded],
    ["Net payments retained", report.payments.netReceived],
    ["Garments picked up", report.pickup.pickedUpCount],
    ["Garments not picked up", report.pickup.unpickedCount],
    ["Active customers", report.customers.active],
    ["Inventory stock items", report.inventory.stockItems],
    ["Inventory movements", report.inventory.movements],
  ];
  await deliverOperationalReportEmail({
    req, res, businessId, recipientEmail: input.recipientEmail,
    title: "Operational Report", period: allTime ? "All available data" : input.from + " to " + input.to, rows,
  });
}

export async function emailAnnualOperationalReport(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const branchId = requireBranchId(req);
  const input = annualReportEmailSchema.parse(req.body);
  const report = await getAnnualReport({ businessId, branchId, year: input.year });
  const rows: Array<[string, string | number]> = [
    ["Payments received", report.revenue.grossPaymentsReceived],
    ["Refunds paid", report.revenue.refunds],
    ["Gross profit", report.revenue.netRevenue],
    ...Object.entries(report.expenses.byCategory).map(([category, amount]) => [
      "Expense — " + category.replaceAll("_", " "),
      amount,
    ] as [string, string | number]),
    ["Total expenses", report.expenses.total],
    [report.profitOrLoss.type, report.profitOrLoss.amount],
    ["Annual invoice count", report.collection.annualInvoiceCount],
    ["Annual invoice value", report.collection.annualInvoiceAmount],
    ["Collected against invoices", report.collection.annualCollectedAmount],
    ["Collection rate (%)", report.collection.collectionRate],
    ["Drop-offs / received orders", report.operationalSummary.totalOrders],
    ["Completed orders", report.operationalSummary.completedOrders],
    ["Cancelled orders", report.operationalSummary.cancelledOrders],
    ["Order completion rate", report.operationalSummary.completionRate.toFixed(1) + "%"],
  ];
  for (const month of report.monthlyTrend) {
    rows.push([month.month + " — gross profit", month.netRevenue]);
    rows.push([month.month + " — expenses", month.totalExpenses]);
    rows.push([month.month + " — profit / loss", month.profitOrLoss]);
  }
  rows.push(["TOTAL OUTSTANDING INVOICES", report.collection.yearEndOutstandingAmount]);
  await deliverOperationalReportEmail({
    req, res, businessId, recipientEmail: input.recipientEmail,
    title: "Annual Operational Report", period: String(input.year), rows,
  });
}
