import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  orderCount: vi.fn(),
  invoiceFindMany: vi.fn(),
  paymentFindMany: vi.fn(),
  accountCreditFindMany: vi.fn(),
  expenseFindMany: vi.fn(),
  payrollPaymentFindMany: vi.fn(),
}));

vi.mock("../../../src/lib/prisma.js", () => ({
  prisma: {
    order: { count: mocks.orderCount },
    invoice: { findMany: mocks.invoiceFindMany },
    payment: { findMany: mocks.paymentFindMany },
    customerAccountTransaction: { findMany: mocks.accountCreditFindMany },
    expense: { findMany: mocks.expenseFindMany },
    payrollPayment: { findMany: mocks.payrollPaymentFindMany },
  },
}));

import { getFinancialStatement } from "../../../src/modules/reports/financial-statement.service.js";

const range = {
  from: new Date("2026-09-01T00:00:00.000Z"),
  to: new Date("2026-09-30T23:59:59.999Z"),
};

describe("getFinancialStatement cash basis", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.orderCount.mockResolvedValueOnce(12).mockResolvedValueOnce(8).mockResolvedValueOnce(2);
    mocks.invoiceFindMany.mockResolvedValue([]);
    mocks.paymentFindMany.mockResolvedValue([]);
    mocks.accountCreditFindMany.mockResolvedValue([]);
    mocks.expenseFindMany.mockResolvedValue([]);
    mocks.payrollPaymentFindMany.mockResolvedValue([]);
  });

  it("uses posted customer payments and paid expenses, not invoice values or unpaid payroll", async () => {
    mocks.invoiceFindMany.mockResolvedValue([
      {
        id: "invoice-1",
        invoiceNumber: "000001",
        totalAmount: 150000,
        createdAt: new Date("2026-09-05T10:00:00.000Z"),
        payments: [
          { amount: 100000, type: "PAYMENT" },
          { amount: 50000, type: "PAYMENT" },
          { amount: 10000, type: "REFUND" },
        ],
      },
      {
        id: "invoice-older",
        invoiceNumber: "000002",
        totalAmount: 30000,
        createdAt: new Date("2026-08-15T10:00:00.000Z"),
        payments: [{ amount: 30000, type: "PAYMENT" }],
      },
    ]);
    mocks.paymentFindMany.mockResolvedValue([
      { id: "payment-1", invoiceId: "invoice-1", amount: 100000, type: "PAYMENT", createdAt: new Date("2026-09-05T10:00:00Z") },
      { id: "payment-2", invoiceId: "invoice-1", amount: 50000, type: "PAYMENT", createdAt: new Date("2026-09-10T10:00:00Z") },
      { id: "refund-1", invoiceId: "invoice-1", amount: 10000, type: "REFUND", createdAt: new Date("2026-09-12T10:00:00Z") },
    ]);
    mocks.expenseFindMany.mockResolvedValue([
      { id: "expense-1", category: "RENT", description: "Rent", amount: 20000, incurredAt: new Date("2026-09-01"), recognizedAt: null, paidAt: new Date("2026-09-02") },
      { id: "expense-2", category: "UTILITIES", description: "Electricity", amount: 5000, incurredAt: new Date("2026-09-04"), recognizedAt: null, paidAt: new Date("2026-09-05") },
    ]);
    mocks.payrollPaymentFindMany.mockResolvedValue([
      { id: "salary-payment-1", employeeId: "employee-1", amount: 30000, createdAt: new Date("2026-09-20T10:00:00Z") },
    ]);

    const report = await getFinancialStatement({ businessId: "business-1", branchId: "branch-1" }, range);

    expect(report.revenue).toEqual({
      grossPaymentsReceived: 150000,
      refunds: 10000,
      netRevenue: 140000,
    });
    expect(report.expenses.explicit).toBe(25000);
    expect(report.expenses.salary).toBe(30000);
    expect(report.expenses.total).toBe(55000);
    expect(report.profitOrLoss).toEqual({ amount: 85000, type: "PROFIT" });
    expect(report.totalOutstandingInvoices).toBe(10000);
    expect(report.operationalSummary).toEqual({
      totalOrders: 12,
      completedOrders: 8,
      cancelledOrders: 2,
      completionRate: 80,
    });
    expect(report.expenses.byCategory).toEqual({
      RENT: 20000,
      SALARY: 30000,
      UTILITIES: 5000,
    });
  });

  it("does not count an unpaid issued invoice as revenue and reports its balance separately", async () => {
    mocks.invoiceFindMany.mockResolvedValue([{
      id: "unpaid",
      invoiceNumber: "000099",
      totalAmount: 20000,
      createdAt: new Date("2026-09-10T10:00:00Z"),
      payments: [],
    }]);

    const report = await getFinancialStatement({ businessId: "business-1", branchId: "branch-1" }, range);

    expect(report.revenue.grossPaymentsReceived).toBe(0);
    expect(report.revenue.netRevenue).toBe(0);
    expect(report.profitOrLoss.amount).toBe(0);
    expect(report.totalOutstandingInvoices).toBe(20000);
    expect(report.detail.outstandingInvoices).toEqual([
      expect.objectContaining({ id: "unpaid", invoiceNumber: "000099", amount: 20000 }),
    ]);
  });

  it("counts customer-account funding once and excludes later account-funded invoice settlement", async () => {
    mocks.paymentFindMany.mockResolvedValue([
      { id: "account-settlement", invoiceId: "invoice-1", amount: 10000, type: "PAYMENT", method: "PAY_FROM_ACCOUNT", createdAt: new Date("2026-09-12T10:00:00Z") },
    ]);
    mocks.accountCreditFindMany.mockResolvedValue([
      { id: "account-credit", branchId: "branch-1", amount: 10000, createdAt: new Date("2026-09-10T10:00:00Z") },
    ]);
    const report = await getFinancialStatement({ businessId: "business-1", branchId: "branch-1" }, range);
    expect(report.revenue.grossPaymentsReceived).toBe(10000);
    expect(report.detail.payments).toEqual([
      expect.objectContaining({ id: "account-credit", source: "CUSTOMER_ACCOUNT_CREDIT", amount: 10000 }),
    ]);
  });

  it("rejects an invalid date range before querying", async () => {
    await expect(getFinancialStatement(
      { businessId: "business-1", branchId: "branch-1" },
      { from: range.to, to: range.from },
    )).rejects.toThrow("The statement start date must be before the end date");
    expect(mocks.invoiceFindMany).not.toHaveBeenCalled();
    expect(mocks.paymentFindMany).not.toHaveBeenCalled();
  });
});
