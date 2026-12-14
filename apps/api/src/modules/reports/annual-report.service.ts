import { prisma } from "../../lib/prisma.js";
import { localMidnightAsUtc } from "./report-date-range.js";
import {
  getBusinessFinancialStatement,
} from "./business-financial-statement.service.js";

export interface AnnualReportInput {
  businessId: string;
  branchId: string;
  year: number;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function zonedYearMonth(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: value("year"), month: value("month") };
}

function monthKey(date: Date, timeZone: string) {
  return zonedYearMonth(date, timeZone).month - 1;
}

function emptyMonth(month: string) {
  return {
    month,
    grossPaymentsReceived: 0,
    refunds: 0,
    netRevenue: 0,
    explicitExpenses: 0,
    salaryExpense: 0,
    totalExpenses: 0,
    profitOrLoss: 0,
  };
}

export async function getAnnualReport(input: AnnualReportInput) {
  const { businessId, branchId, year } = input;

  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: {
      id: true,
      currencyCode: true,
      timezone: true,
    },
  });

  if (!business) {
    throw new Error("Business not found");
  }

  const timeZone = business.timezone || "Africa/Lagos";
  const from = localMidnightAsUtc(new Date(Date.UTC(year, 0, 1)), timeZone);
  const toExclusive = localMidnightAsUtc(new Date(Date.UTC(year + 1, 0, 1)), timeZone);
  const to = new Date(toExclusive.getTime() - 1);

  const report = await getBusinessFinancialStatement(businessId, {
    from,
    to: toExclusive,
  }, branchId);

  const outstandingInvoices = await prisma.invoice.findMany({
    where: {
      businessId,
      branchId,
      OR: [
        { status: "ISSUED" },
        { status: "VOID", voidedAt: { gt: to } },
      ],
      createdAt: {
        lte: to,
      },
    },
    select: {
      id: true,
      invoiceNumber: true,
      branchId: true,
      totalAmount: true,
      createdAt: true,
    },
    orderBy: {
      createdAt: "asc",
    },
  });

  const outstandingInvoiceIds = outstandingInvoices.map((invoice) => invoice.id);

  const payments =
    outstandingInvoiceIds.length > 0
      ? await prisma.payment.findMany({
          where: {
            businessId,
            branchId,
            invoiceId: {
              in: outstandingInvoiceIds,
            },
            status: "POSTED",
            createdAt: {
              lte: to,
            },
          },
          select: {
            invoiceId: true,
            amount: true,
            type: true,
          },
        })
      : [];

  const paidByInvoice = new Map<string, number>();

  for (const payment of payments) {
    const current = paidByInvoice.get(payment.invoiceId) ?? 0;

    paidByInvoice.set(
      payment.invoiceId,
      current + (payment.type === "REFUND" ? -payment.amount : payment.amount),
    );
  }

  const outstanding = outstandingInvoices
    .map((invoice) => {
      const collected = Math.max(
        0,
        Math.min(invoice.totalAmount, paidByInvoice.get(invoice.id) ?? 0),
      );

      return {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        branchId: invoice.branchId,
        date: invoice.createdAt,
        amount: invoice.totalAmount,
        collected,
        outstanding: Math.max(0, invoice.totalAmount - collected),
      };
    })
    .filter((invoice) => invoice.outstanding > 0);

  const annualInvoices = report.detail.invoices;

  const annualCollectedAmount = annualInvoices.reduce(
    (sum, invoice) =>
      sum +
      Math.max(
        0,
        Math.min(
          invoice.amount,
          paidByInvoice.get(invoice.id) ?? 0,
        ),
      ),
    0,
  );

  const annualInvoiceAmount = annualInvoices.reduce(
    (sum, invoice) => sum + invoice.amount,
    0,
  );

  const annualInvoiceIds = new Set(annualInvoices.map((invoice) => invoice.id));

  const annualOutstandingAmount = outstanding.reduce(
    (sum, invoice) =>
      sum + (annualInvoiceIds.has(invoice.invoiceId) ? invoice.outstanding : 0),
    0,
  );

  const annualCollectionRate =
    annualInvoiceAmount > 0
      ? (annualCollectedAmount / annualInvoiceAmount) * 100
      : 0;

  const monthly = MONTHS.map((month) => emptyMonth(month));

  for (const payment of report.detail.payments) {
    monthly[monthKey(new Date(payment.createdAt), timeZone)]!.grossPaymentsReceived +=
      payment.amount;
  }

  for (const refund of report.detail.refunds) {
    monthly[monthKey(new Date(refund.createdAt), timeZone)]!.refunds += refund.amount;
  }

  for (const expense of report.detail.recognizedExpenses) {
    monthly[monthKey(new Date(expense.paidAt ?? expense.incurredAt), timeZone)]!
      .explicitExpenses += expense.amount;
  }

  for (const payroll of report.detail.finalizedPayroll) {
    monthly[monthKey(new Date(payroll.periodStart), timeZone)]!.salaryExpense +=
      payroll.grossPay;
  }

  for (const bucket of monthly) {
    bucket.netRevenue = bucket.grossPaymentsReceived - bucket.refunds;
    bucket.totalExpenses =
      bucket.explicitExpenses + bucket.salaryExpense;
    bucket.profitOrLoss = bucket.netRevenue - bucket.totalExpenses;
  }

  const outstandingAmount = outstanding.reduce(
    (sum, invoice) => sum + invoice.outstanding,
    0,
  );

  const outstandingByYearMonth: Record<
    string,
    Record<
      string,
      {
        invoiceCount: number;
        outstandingAmount: number;
        invoices: Array<{
          invoiceId: string;
          invoiceNumber: string;
          amount: number;
          collected: number;
          outstanding: number;
          date: string;
        }>;
      }
    >
  > = {};

  for (const invoice of outstanding) {
    const { year: invoiceYearNumber, month: invoiceMonthNumber } = zonedYearMonth(
      new Date(invoice.date),
      timeZone,
    );
    const invoiceYear = String(invoiceYearNumber);
    const invoiceMonth = MONTHS[invoiceMonthNumber - 1]!;

    outstandingByYearMonth[invoiceYear] ??= {};
    outstandingByYearMonth[invoiceYear][invoiceMonth] ??= {
      invoiceCount: 0,
      outstandingAmount: 0,
      invoices: [],
    };

    const bucket = outstandingByYearMonth[invoiceYear][invoiceMonth]!;

    bucket.invoiceCount += 1;
    bucket.outstandingAmount += invoice.outstanding;
    bucket.invoices.push({
      invoiceId: invoice.invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      amount: invoice.amount,
      collected: invoice.collected,
      outstanding: invoice.outstanding,
      date: invoice.date.toISOString(),
    });
  }

  const managementInsights: string[] = [];

  if (report.profitOrLoss.amount >= 0) {
    managementInsights.push(
      `The business recorded a profit of ${report.profitOrLoss.amount.toLocaleString()} for ${year}.`,
    );
  } else {
    managementInsights.push(
      `The business recorded a loss of ${Math.abs(report.profitOrLoss.amount).toLocaleString()} for ${year}.`,
    );
  }

  if (outstandingAmount > 0) {
    managementInsights.push(
      `Outstanding invoices at year-end total ${outstandingAmount.toLocaleString()}.`,
    );
  } else {
    managementInsights.push(
      "There were no outstanding invoices at year-end.",
    );
  }

  const eligibleOrders = Math.max(
    report.operationalSummary.totalOrders - report.operationalSummary.cancelledOrders,
    0,
  );
  if (eligibleOrders > 0) {
    managementInsights.push(
      `Order completion was ${report.operationalSummary.completionRate.toFixed(1)}% (${report.operationalSummary.completedOrders} of ${eligibleOrders} non-cancelled orders).`,
    );
  } else {
    managementInsights.push("No non-cancelled orders were recorded for the year.");
  }

  if (annualCollectionRate < 70 && annualInvoiceAmount > 0) {
    managementInsights.push(
      `Collection performance was ${annualCollectionRate.toFixed(1)}%; management should review overdue balances and collection follow-up.`,
    );
  } else if (annualInvoiceAmount > 0) {
    managementInsights.push(
      `Collection performance was ${annualCollectionRate.toFixed(1)}%.`,
    );
  }

  const highestExpenseCategory = Object.entries(
    report.expenses.byCategory,
  ).sort(([, a], [, b]) => b - a)[0];

  if (highestExpenseCategory) {
    managementInsights.push(
      `The largest recognized expense category was ${highestExpenseCategory[0]} at ${highestExpenseCategory[1].toLocaleString()}.`,
    );
  }

  const lossMonths = monthly.filter((item) => item.profitOrLoss < 0);

  if (lossMonths.length > 0) {
    managementInsights.push(
      `${lossMonths.length} month${lossMonths.length === 1 ? "" : "s"} recorded a loss and should be reviewed for revenue and expense drivers.`,
    );
  }

  return {
    period: {
      year,
      from,
      to,
    },
    currencyCode: business.currencyCode,
    revenue: report.revenue,
    expenses: report.expenses,
    profitOrLoss: report.profitOrLoss,
    collection: {
      annualInvoiceCount: annualInvoices.length,
      annualInvoiceAmount,
      annualCollectedAmount,
      annualOutstandingAmount,
      collectionRate: annualCollectionRate,
      yearEndOutstandingAmount: outstandingAmount,
    },
    outstandingByYearMonth,
    monthlyTrend: monthly,
    branchSummary: report.branchSummary,
    operationalSummary: report.operationalSummary,
    managementInsights,
  };
}
