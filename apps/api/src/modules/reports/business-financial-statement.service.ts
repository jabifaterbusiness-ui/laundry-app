import { prisma } from "../../lib/prisma.js";

/** A half-open reporting interval: from is inclusive and to is exclusive. */
export interface BusinessFinancialStatementDateRange {
  from: Date;
  to: Date;
}

/**
 * Business-wide or branch-scoped cash-basis financial statement.
 * Only POSTED customer payments and refunds in the selected period affect
 * revenue. Invoice balances are shown separately as at the period end.
 * Approved expenses affect the statement only after an explicit paid action;
 * payroll affects it only through POSTED payroll disbursements.
 */
export async function getBusinessFinancialStatement(
  businessId: string,
  range: BusinessFinancialStatementDateRange,
  branchId?: string,
) {
  if (range.from >= range.to) {
    throw new Error("The statement start date must be before the exclusive end boundary");
  }

  const scope = { businessId, ...(branchId ? { branchId } : {}) };
  const [
    invoicesAsOfPeriodEnd,
    periodPayments,
    accountCredits,
    paidExpenses,
    unpaidRecognizedExpenses,
    salaryPayments,
    ordersTotal,
    ordersCompleted,
    ordersCancelled,
  ] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        ...scope,
        OR: [
          { status: "ISSUED" },
          { status: "VOID", voidedAt: { gt: range.to } },
        ],
        createdAt: { lt: range.to },
      },
      select: {
        id: true,
        branchId: true,
        invoiceNumber: true,
        totalAmount: true,
        createdAt: true,
        payments: {
          where: { status: "POSTED", createdAt: { lt: range.to } },
          select: { amount: true, type: true },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.payment.findMany({
      where: {
        ...scope,
        status: "POSTED",
        createdAt: { gte: range.from, lt: range.to },
      },
      select: {
        id: true,
        branchId: true,
        invoiceId: true,
        amount: true,
        type: true,
        method: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.customerAccountTransaction.findMany({
      where: {
        ...scope,
        type: "CREDIT",
        createdAt: { gte: range.from, lt: range.to },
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
        ...scope,
        status: "APPROVED",
        paidAt: { gte: range.from, lt: range.to },
      },
      select: {
        id: true,
        branchId: true,
        category: true,
        description: true,
        amount: true,
        incurredAt: true,
        recognizedAt: true,
        paidAt: true,
      },
      orderBy: { paidAt: "asc" },
    }),
    prisma.expense.findMany({
      where: {
        ...scope,
        status: "APPROVED",
        paidAt: null,
        recognizedAt: { gte: range.from, lt: range.to },
      },
      select: {
        id: true,
        branchId: true,
        category: true,
        description: true,
        amount: true,
        incurredAt: true,
        recognizedAt: true,
        paidAt: true,
      },
      orderBy: { recognizedAt: "asc" },
    }),
    prisma.payrollPayment.findMany({
      where: {
        ...scope,
        status: "POSTED",
        createdAt: { gte: range.from, lt: range.to },
      },
      select: {
        id: true,
        branchId: true,
        employeeId: true,
        amount: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.order.count({
      where: { ...scope, createdAt: { gte: range.from, lt: range.to } },
    }),
    prisma.order.count({
      where: {
        ...scope,
        status: { in: ["PICKED_UP", "COMPLETED"] },
        createdAt: { gte: range.from, lt: range.to },
      },
    }),
    prisma.order.count({
      where: { ...scope, status: "CANCELLED", createdAt: { gte: range.from, lt: range.to } },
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
        branchId: invoice.branchId,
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

  const branchTotals = new Map<string, {
    revenue: number;
    refunds: number;
    expenses: number;
    salary: number;
    profitOrLoss: number;
  }>();
  function getBranchTotals(id: string) {
    const existing = branchTotals.get(id);
    if (existing) return existing;
    const created = { revenue: 0, refunds: 0, expenses: 0, salary: 0, profitOrLoss: 0 };
    branchTotals.set(id, created);
    return created;
  }
  for (const payment of customerPayments) getBranchTotals(payment.branchId).revenue += payment.amount;
  for (const refund of refunds) getBranchTotals(refund.branchId).refunds += refund.amount;
  for (const expense of paidExpenses) getBranchTotals(expense.branchId).expenses += expense.amount;
  for (const payment of salaryPayments) getBranchTotals(payment.branchId).salary += payment.amount;
  for (const totals of branchTotals.values()) {
    totals.profitOrLoss = totals.revenue - totals.refunds - totals.expenses - totals.salary;
  }

  const periodInvoices = invoicesAsOfPeriodEnd.filter(
    (invoice) => invoice.createdAt >= range.from && invoice.createdAt < range.to,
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
    branchSummary: Object.fromEntries(
      Array.from(branchTotals.entries()).map(([id, totals]) => [id, {
        revenue: totals.revenue,
        refunds: totals.refunds,
        netRevenue: totals.revenue - totals.refunds,
        expenses: totals.expenses,
        salary: totals.salary,
        totalExpenses: totals.expenses + totals.salary,
        profitOrLoss: totals.profitOrLoss,
      }]),
    ),
    detail: {
      invoices: periodInvoices.map((invoice) => ({
        id: invoice.id,
        branchId: invoice.branchId,
        invoiceNumber: invoice.invoiceNumber,
        amount: invoice.totalAmount,
        createdAt: invoice.createdAt,
      })),
      payments: customerPayments.map((payment) => ({
        id: payment.id,
        branchId: payment.branchId,
        invoiceId: payment.invoiceId,
        amount: payment.amount,
        createdAt: payment.createdAt,
        source: payment.source,
      })),
      refunds: refunds.map((refund) => ({
        id: refund.id,
        branchId: refund.branchId,
        invoiceId: refund.invoiceId,
        amount: refund.amount,
        createdAt: refund.createdAt,
      })),
      outstandingInvoices,
      recognizedExpenses: paidExpenses.map((expense) => ({
        id: expense.id,
        branchId: expense.branchId,
        category: expense.category,
        description: expense.description,
        amount: expense.amount,
        incurredAt: expense.incurredAt,
        recognizedAt: expense.recognizedAt,
        paidAt: expense.paidAt,
      })),
      unpaidRecognizedExpenses: unpaidRecognizedExpenses.map((expense) => ({
        id: expense.id,
        branchId: expense.branchId,
        category: expense.category,
        description: expense.description,
        amount: expense.amount,
        incurredAt: expense.incurredAt,
        recognizedAt: expense.recognizedAt,
        paidAt: expense.paidAt,
      })),
      finalizedPayroll: salaryPayments.map((payment) => ({
        id: payment.id,
        branchId: payment.branchId,
        employeeId: payment.employeeId,
        grossPay: payment.amount,
        periodStart: payment.createdAt,
        periodEnd: payment.createdAt,
      })),
    },
    counts: {
      invoices: periodInvoices.length,
      payments: customerPayments.length,
      orders: ordersTotal,
      refunds: refunds.length,
      outstandingInvoices: outstandingInvoices.length,
      recognizedExpenses: paidExpenses.length,
      finalizedPayrollRecords: salaryPayments.length,
      branches: branchTotals.size,
    },
  };
}
