import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  order: { count: vi.fn() },
  invoice: { findMany: vi.fn() },
  payment: { findMany: vi.fn() },
  customerAccountTransaction: { findMany: vi.fn() },
  expense: { findMany: vi.fn() },
  payrollPayment: { findMany: vi.fn() },
}));

vi.mock("../../../src/lib/prisma.js", () => ({ prisma: prismaMock }));

import { getBusinessFinancialStatement } from "../../../src/modules/reports/business-financial-statement.service.js";

const range = {
  from: new Date("2026-09-01T00:00:00Z"),
  to: new Date("2026-10-01T00:00:00Z"),
};

describe("getBusinessFinancialStatement cash basis", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.order.count.mockResolvedValueOnce(12).mockResolvedValueOnce(8).mockResolvedValueOnce(2);
    prismaMock.invoice.findMany.mockResolvedValue([]);
    prismaMock.payment.findMany.mockResolvedValue([]);
    prismaMock.customerAccountTransaction.findMany.mockResolvedValue([]);
    prismaMock.expense.findMany.mockResolvedValue([]);
    prismaMock.payrollPayment.findMany.mockResolvedValue([]);
  });

  it("consolidates posted cash receipts, paid expenses and period-end outstanding invoices", async () => {
    prismaMock.invoice.findMany.mockResolvedValue([
      {
        id: "invoice-1", branchId: "branch-a", invoiceNumber: "000001",
        totalAmount: 100000, createdAt: new Date("2026-09-05T10:00:00Z"),
        payments: [
          { amount: 60000, type: "PAYMENT" },
          { amount: 10000, type: "REFUND" },
        ],
      },
      {
        id: "invoice-2", branchId: "branch-b", invoiceNumber: "000002",
        totalAmount: 50000, createdAt: new Date("2026-09-10T10:00:00Z"),
        payments: [{ amount: 50000, type: "PAYMENT" }],
      },
    ]);
    prismaMock.payment.findMany.mockResolvedValue([
      { id: "payment-a", branchId: "branch-a", invoiceId: "invoice-1", amount: 60000, type: "PAYMENT", createdAt: new Date("2026-09-05T10:00:00Z") },
      { id: "payment-b", branchId: "branch-b", invoiceId: "invoice-2", amount: 50000, type: "PAYMENT", createdAt: new Date("2026-09-10T10:00:00Z") },
      { id: "refund-a", branchId: "branch-a", invoiceId: "invoice-1", amount: 10000, type: "REFUND", createdAt: new Date("2026-09-12T10:00:00Z") },
    ]);
    prismaMock.expense.findMany.mockImplementation(async (args) => {
      const where = args.where as { paidAt?: unknown };
      if (where.paidAt === null) return [];
      return [
        { id: "expense-a", branchId: "branch-a", category: "RENT", description: "Rent", amount: 20000, incurredAt: new Date("2026-09-01"), recognizedAt: null, paidAt: new Date("2026-09-02") },
        { id: "expense-b", branchId: "branch-b", category: "UTILITIES", description: "Electricity", amount: 5000, incurredAt: new Date("2026-09-03"), recognizedAt: null, paidAt: new Date("2026-09-04") },
      ] as never;
    });
    prismaMock.payrollPayment.findMany.mockResolvedValue([
      { id: "salary-a", branchId: "branch-a", employeeId: "employee-1", amount: 30000, createdAt: new Date("2026-09-20T10:00:00Z") },
      { id: "salary-b", branchId: "branch-b", employeeId: "employee-2", amount: 20000, createdAt: new Date("2026-09-20T10:00:00Z") },
    ]);

    const report = await getBusinessFinancialStatement("business-1", range);

    expect(report.revenue).toEqual({
      grossPaymentsReceived: 110000,
      refunds: 10000,
      netRevenue: 100000,
    });
    expect(report.expenses).toEqual({
      explicit: 25000,
      salary: 50000,
      total: 75000,
      byCategory: { RENT: 20000, SALARY: 50000, UTILITIES: 5000 },
    });
    expect(report.profitOrLoss).toEqual({ amount: 25000, type: "PROFIT" });
    expect(report.totalOutstandingInvoices).toBe(50000);
    expect(report.operationalSummary).toEqual({
      totalOrders: 12, completedOrders: 8, cancelledOrders: 2, completionRate: 80,
    });
    expect(report.branchSummary["branch-a"]).toEqual({
      revenue: 60000, refunds: 10000, netRevenue: 50000,
      expenses: 20000, salary: 30000, totalExpenses: 50000, profitOrLoss: 0,
    });
    expect(report.counts).toEqual({
      invoices: 2, payments: 2, orders: 12, refunds: 1,
      outstandingInvoices: 1, recognizedExpenses: 2,
      finalizedPayrollRecords: 2, branches: 2,
    });
  });

  it("lists approved recognized-but-unpaid expenses without adding them to cash-basis totals", async () => {
    prismaMock.expense.findMany.mockImplementation(async (args) => {
      const where = args.where as { paidAt?: unknown };
      if (where.paidAt === null) {
        return [{
          id: "expense-unpaid",
          branchId: "branch-a",
          category: "UTILITIES",
          description: "AEDC electricity",
          amount: 304000,
          incurredAt: new Date("2026-12-04T00:00:00.000Z"),
          recognizedAt: new Date("2026-12-04T11:33:00.000Z"),
          paidAt: null,
        }] as never;
      }
      return [] as never;
    });

    const report = await getBusinessFinancialStatement("business-1", range);
    expect(report.detail.unpaidRecognizedExpenses).toEqual([
      expect.objectContaining({ id: "expense-unpaid", description: "AEDC electricity", amount: 304000 }),
    ]);
    expect(report.expenses.total).toBe(0);
  });

  it("restricts every source query to the requested branch", async () => {
    await getBusinessFinancialStatement("business-1", range, "branch-a");
    expect(prismaMock.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: "business-1", branchId: "branch-a" }),
    }));
    expect(prismaMock.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: "business-1", branchId: "branch-a" }),
    }));
    expect(prismaMock.customerAccountTransaction.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: "business-1", branchId: "branch-a", type: "CREDIT" }),
    }));
    expect(prismaMock.expense.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: "business-1", branchId: "branch-a" }),
    }));
    expect(prismaMock.payrollPayment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: "business-1", branchId: "branch-a" }),
    }));
  });

  it("uses an exclusive period end for cash transactions and outstanding invoice snapshots", async () => {
    await getBusinessFinancialStatement("business-1", range);
    expect(prismaMock.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ createdAt: { lt: range.to } }),
    }));
    expect(prismaMock.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ createdAt: { gte: range.from, lt: range.to } }),
    }));
    expect(prismaMock.expense.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ paidAt: { gte: range.from, lt: range.to } }),
    }));
    expect(prismaMock.payrollPayment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ createdAt: { gte: range.from, lt: range.to } }),
    }));
  });

  it("rejects an empty or reversed date range", async () => {
    await expect(getBusinessFinancialStatement("business-1", { from: range.to, to: range.to }))
      .rejects.toThrow("The statement start date must be before the exclusive end boundary");
    await expect(getBusinessFinancialStatement("business-1", { from: range.to, to: range.from }))
      .rejects.toThrow("The statement start date must be before the exclusive end boundary");
    expect(prismaMock.invoice.findMany).not.toHaveBeenCalled();
  });
});
