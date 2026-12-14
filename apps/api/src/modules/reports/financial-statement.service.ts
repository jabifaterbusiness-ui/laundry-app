import { prisma } from "../../lib/prisma.js";

export interface FinancialStatementScope {
  businessId: string;
  branchId: string;
}

export interface FinancialStatementDateRange {
  from: Date;
  to: Date;
}

/**
 * Cash-basis financial statement.
 *
 * Revenue is based only on successful POSTED customer payment transactions
 * received during the selected period. Issued invoices and order values are
 * operational/customer-balance information, never revenue by themselves.
 * Refunds reduce revenue when the refund transaction is POSTED.
 *
 * Expenses enter the cash-basis result only when an approved expense is
 * explicitly marked paid. Payroll is included only from POSTED payroll
 * payment transactions, not merely finalized payroll records.
 */
export async function getFinancialStatement(
  scope: FinancialStatementScope,
  range: FinancialStatementDateRange,
) {
  if (range.from > range.to) {
    throw new Error("The statement start date must be before the end date");
  }

  const [
    invoicesAsOfPeriodEnd,
    periodPayments,
    accountCredits,
    paidExpenses,
    salaryPayments,
    ordersTotal,
    ordersCompleted,
    ordersCancelled,
  ] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        OR: [
          { status: "ISSUED" },
          { status: "VOID", voidedAt: { gt: range.to } },
        ],
        createdAt: { lte: range.to },
      },
      select: {
        id: true,
        invoiceNumber: true,
        totalAmount: true,
        createdAt: true,
        payments: {
          where: {
            status: "POSTED",
            createdAt: { lte: range.to },
          },
          select: { amount: true, type: true },
        },
      },
      orderBy: { createdAt: "asc" },
    }),

    prisma.payment.findMany({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: "POSTED",
        createdAt: { gte: range.from, lte: range.to },
      },
      select: {
        id: true,
        invoiceId: true,
        amount: true,
        type: true,
        method: true,
        branchId: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),

    prisma.customerAccountTransaction.findMany({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        type: "CREDIT",
        createdAt: { gte: range.from, lte: range.to },
      },
      select: {
        id: true,
        branchId: true,
        amount: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),

    prisma.expense.findMany({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: "APPROVED",
        paidAt: { gte: range.from, lte: range.to },
      },
      select: {
        id: true,
        category: true,
        description: true,
        amount: true,
        incurredAt: true,
        recognizedAt: true,
        paidAt: true,
      },
      orderBy: { paidAt: "asc" },
    }),

    prisma.payrollPayment.findMany({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: "POSTED",
        createdAt: { gte: range.from, lte: range.to },
      },
      select: {
        id: true,
        employeeId: true,
        amount: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),

    prisma.order.count({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        createdAt: { gte: range.from, lte: range.to },
      },
    }),

    prisma.order.count({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: { in: ["PICKED_UP", "COMPLETED"] },
        createdAt: { gte: range.from, lte: range.to },
      },
    }),

    prisma.order.count({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: "CANCELLED",
        createdAt: { gte: range.from, lte: range.to },
      },
    }),
  ]);

  const invoicePayments = periodPayments
    .filter((payment) => payment.type === "PAYMENT" && payment.method !== "PAY_FROM_ACCOUNT")
    .map((payment) => ({
      id: payment.id,
      invoiceId: payment.invoiceId,
      branchId: payment.branchId,
      amount: payment.amount,
      createdAt: payment.createdAt,
      source: "INVOICE_PAYMENT" as const,
    }));
  const customerAccountCredits = accountCredits.map((credit) => ({
    id: credit.id,
    invoiceId: null,
    branchId: credit.branchId,
    amount: credit.amount,
    createdAt: credit.createdAt,
    source: "CUSTOMER_ACCOUNT_CREDIT" as const,
  }));
  const customerPayments = [...invoicePayments, ...customerAccountCredits];
  const refunds = periodPayments.filter((payment) => payment.type === "REFUND");
  const grossPaymentsReceived = customerPayments.reduce((sum, payment) => sum + payment.amount, 0);
  const refundAmount = refunds.reduce((sum, refund) => sum + refund.amount, 0);
  const netRevenue = grossPaymentsReceived - refundAmount;

  const explicitExpenses = paidExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const salaryExpense = salaryPayments.reduce((sum, payment) => sum + payment.amount, 0);
  const totalExpenses = explicitExpenses + salaryExpense;
  const profitOrLoss = netRevenue - totalExpenses;

  const outstandingInvoices = invoicesAsOfPeriodEnd
    .map((invoice) => {
      const paidNet = invoice.payments.reduce(
        (sum, payment) => sum + (payment.type === "REFUND" ? -payment.amount : payment.amount),
        0,
      );
      return {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        amount: Math.max(invoice.totalAmount - paidNet, 0),
        createdAt: invoice.createdAt,
      };
    })
    .filter((invoice) => invoice.amount > 0);
  const totalOutstandingInvoices = outstandingInvoices.reduce((sum, invoice) => sum + invoice.amount, 0);

  const eligibleOrders = Math.max(ordersTotal - ordersCancelled, 0);
  const orderCompletionRate = eligibleOrders > 0
    ? (Math.min(ordersCompleted, eligibleOrders) / eligibleOrders) * 100
    : 0;

  const expensesByCategory = new Map<string, number>();
  for (const expense of paidExpenses) {
    expensesByCategory.set(
      expense.category,
      (expensesByCategory.get(expense.category) ?? 0) + expense.amount,
    );
  }
  if (salaryExpense > 0) {
    expensesByCategory.set("SALARY", (expensesByCategory.get("SALARY") ?? 0) + salaryExpense);
  }

  const periodInvoices = invoicesAsOfPeriodEnd.filter(
    (invoice) => invoice.createdAt >= range.from && invoice.createdAt <= range.to,
  );

  return {
    period: { from: range.from, to: range.to },
    revenue: {
      grossPaymentsReceived,
      refunds: refundAmount,
      netRevenue,
    },
    expenses: {
      explicit: explicitExpenses,
      salary: salaryExpense,
      total: totalExpenses,
      byCategory: Object.fromEntries(
        Array.from(expensesByCategory.entries()).sort(([a], [b]) => a.localeCompare(b)),
      ),
    },
    profitOrLoss: {
      amount: profitOrLoss,
      type: profitOrLoss >= 0 ? "PROFIT" : "LOSS",
    },
    totalOutstandingInvoices,
    operationalSummary: {
      totalOrders: ordersTotal,
      completedOrders: ordersCompleted,
      cancelledOrders: ordersCancelled,
      completionRate: orderCompletionRate,
    },
    detail: {
      invoices: periodInvoices.map((invoice) => ({
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        amount: invoice.totalAmount,
        createdAt: invoice.createdAt,
      })),
      payments: customerPayments.map((payment) => ({
        id: payment.id,
        invoiceId: payment.invoiceId,
        amount: payment.amount,
        createdAt: payment.createdAt,
        source: payment.source,
      })),
      refunds: refunds.map((refund) => ({
        id: refund.id,
        invoiceId: refund.invoiceId,
        amount: refund.amount,
        createdAt: refund.createdAt,
      })),
      outstandingInvoices,
      recognizedExpenses: paidExpenses.map((expense) => ({
        id: expense.id,
        category: expense.category,
        description: expense.description,
        amount: expense.amount,
        incurredAt: expense.incurredAt,
        recognizedAt: expense.recognizedAt,
        paidAt: expense.paidAt,
      })),
      finalizedPayroll: salaryPayments.map((payment) => ({
        id: payment.id,
        employeeId: payment.employeeId,
        grossPay: payment.amount,
        periodStart: payment.createdAt,
        periodEnd: payment.createdAt,
      })),
    },
    counts: {
      orders: ordersTotal,
      invoices: periodInvoices.length,
      payments: customerPayments.length,
      refunds: refunds.length,
      outstandingInvoices: outstandingInvoices.length,
      recognizedExpenses: paidExpenses.length,
      finalizedPayrollRecords: salaryPayments.length,
    },
  };
}
