import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  orderCount: vi.fn(),
  orderAggregate: vi.fn(),
  businessFindUnique: vi.fn(),
  invoiceFindMany: vi.fn(),
  paymentFindMany: vi.fn(),
  paymentAggregate: vi.fn(),
  paymentCount: vi.fn(),
  accountCreditFindMany: vi.fn(),
  accountCreditAggregate: vi.fn(),
  accountCreditCount: vi.fn(),
  customerCount: vi.fn(),
  branchResourceShareFindMany: vi.fn(),
  inventoryStockCount: vi.fn(),
  inventoryMovementCount: vi.fn(),
  garmentFindMany: vi.fn(),
  garmentCount: vi.fn(),
  expenseFindMany: vi.fn(),
}));

vi.mock("../../../src/lib/prisma.js", () => ({
  prisma: {
    business: { findUnique: mocks.businessFindUnique },
    order: {
      count: mocks.orderCount,
      aggregate: mocks.orderAggregate,
    },
    invoice: { findMany: mocks.invoiceFindMany },
    payment: {
      findMany: mocks.paymentFindMany,
      aggregate: mocks.paymentAggregate,
      count: mocks.paymentCount,
    },
    customerAccountTransaction: {
      findMany: mocks.accountCreditFindMany,
      aggregate: mocks.accountCreditAggregate,
      count: mocks.accountCreditCount,
    },
    customer: { count: mocks.customerCount },
    branchResourceShare: { findMany: mocks.branchResourceShareFindMany },
    inventoryStock: { count: mocks.inventoryStockCount },
    inventoryMovement: { count: mocks.inventoryMovementCount },
    garment: { findMany: mocks.garmentFindMany, count: mocks.garmentCount },
    expense: { findMany: mocks.expenseFindMany },
  },
}));

vi.mock("../../../src/modules/branches/branch-resource-scope.service.js", () => ({
  getBranchResourceScope: vi.fn(async ({ branchId }: { branchId: string }) => ({
    ownerBranchIds: [branchId],
    resourceIds: [],
    editableOwnerBranchIds: [branchId],
    editableResourceIds: [],
  })),
}));

import { getDashboardReport, getTodaysReport } from "../../../src/modules/reports/reports.service.js";

describe("reports.service", () => {
  const from = new Date("2026-09-01T00:00:00.000Z");
  const to = new Date("2026-09-30T23:59:59.999Z");

  beforeEach(() => {
    vi.clearAllMocks();

    mocks.orderCount.mockResolvedValue(12);
    mocks.orderAggregate.mockResolvedValue({ _sum: { orderTotal: null } });
    mocks.businessFindUnique.mockResolvedValue({ timezone: "Africa/Lagos" });
    mocks.invoiceFindMany.mockResolvedValue([]);
    mocks.paymentFindMany.mockResolvedValue([]);
    mocks.paymentAggregate.mockResolvedValue({
      _sum: { amount: null },
    });
    mocks.customerCount.mockResolvedValue(40);
    mocks.branchResourceShareFindMany.mockResolvedValue([]);
    mocks.inventoryStockCount.mockResolvedValue(8);
    mocks.inventoryMovementCount.mockResolvedValue(20);
    mocks.garmentFindMany.mockResolvedValue([]);
    mocks.paymentCount.mockResolvedValue(0);
    mocks.accountCreditFindMany.mockResolvedValue([]);
    mocks.accountCreditAggregate.mockResolvedValue({ _sum: { amount: null } });
    mocks.accountCreditCount.mockResolvedValue(0);
    mocks.garmentCount.mockResolvedValue(0);
    mocks.expenseFindMany.mockResolvedValue([]);
  });

  it("reports payment and pickup events recorded today in the active branch", async () => {
    mocks.paymentCount.mockResolvedValue(3);
    mocks.accountCreditCount.mockResolvedValue(1);
    mocks.accountCreditAggregate.mockResolvedValue({ _sum: { amount: 25000 } });
    mocks.paymentAggregate
      .mockResolvedValueOnce({ _sum: { amount: 85000 } })
      .mockResolvedValueOnce({ _sum: { amount: 5000 } });
    mocks.orderCount.mockResolvedValue(2);
    mocks.orderAggregate
      .mockResolvedValueOnce({ _sum: { orderTotal: 200000 } })
      .mockResolvedValueOnce({ _sum: { orderTotal: 150000 } });

    const result = await getTodaysReport({
      businessId: "business-7",
      branchId: "branch-4",
      userId: "user-2",
    });

    expect(result.timeZone).toBe("Africa/Lagos");
    expect(result.orders).toEqual({
      orderValueReceived: 200000,
    });
    expect(result.payments).toEqual({
      transactionCount: 4,
      amountReceived: 110000,
      accountCredits: 25000,
      refundAmount: 5000,
      netCollected: 105000,
    });
    expect(result.pickups).toEqual({
      orderCount: 2,
      orderValue: 150000,
    });

    expect(mocks.paymentCount).toHaveBeenCalledWith({
      where: expect.objectContaining({
        businessId: "business-7",
        branchId: "branch-4",
        status: "POSTED",
        type: "PAYMENT",
        method: { not: "PAY_FROM_ACCOUNT" },
        createdAt: {
          gte: result.period.from,
          lt: result.period.to,
        },
      }),
    });
    expect(mocks.orderCount).toHaveBeenCalledWith({
      where: expect.objectContaining({
        businessId: "business-7",
        branchId: "branch-4",
        status: "PICKED_UP",
        pickedUpAt: {
          gte: result.period.from,
          lt: result.period.to,
        },
      }),
    });
    expect(mocks.orderAggregate).toHaveBeenNthCalledWith(1, {
      where: expect.objectContaining({
        businessId: "business-7",
        branchId: "branch-4",
        createdAt: {
          gte: result.period.from,
          lt: result.period.to,
        },
      }),
      _sum: { orderTotal: true },
    });
    expect(mocks.orderAggregate).toHaveBeenNthCalledWith(2, {
      where: expect.objectContaining({
        businessId: "business-7",
        branchId: "branch-4",
        status: "PICKED_UP",
        pickedUpAt: {
          gte: result.period.from,
          lt: result.period.to,
        },
      }),
      _sum: { orderTotal: true },
    });
  });

  it("returns a branch-scoped collection report", async () => {
    mocks.invoiceFindMany.mockResolvedValue([
      {
        id: "invoice-1",
        invoiceNumber: "000001",
        totalAmount: 500000,
        createdAt: new Date("2026-09-05T10:00:00.000Z"),
        status: "ISSUED",
        orderId: "order-1",
      },
      {
        id: "invoice-2",
        invoiceNumber: "000002",
        totalAmount: 100000,
        createdAt: new Date("2026-09-06T10:00:00.000Z"),
        status: "ISSUED",
        orderId: "order-2",
      },
    ]);

    mocks.paymentFindMany
      .mockResolvedValueOnce([
        { invoiceId: "invoice-1", amount: 350000, type: "PAYMENT" },
        { invoiceId: "invoice-1", amount: 25000, type: "REFUND" },
        { invoiceId: "invoice-2", amount: 100000, type: "PAYMENT" },
      ])
      .mockResolvedValueOnce([
        { invoiceId: "invoice-1", amount: 350000, type: "PAYMENT", method: "CASH" },
        { invoiceId: "invoice-1", amount: 25000, type: "REFUND", method: "POS" },
        { invoiceId: "invoice-2", amount: 100000, type: "PAYMENT", method: "TRANSFER" },
        { invoiceId: "old-invoice", amount: 50000, type: "PAYMENT", method: "POS" },
      ]);
    mocks.expenseFindMany.mockResolvedValue([{
      id: "expense-1", description: "Detergent", category: "INVENTORY", incurredAt: new Date("2026-09-08T10:00:00.000Z"),
      amount: 70000, reference: "SUP-77", note: "Bulk detergent",
    }]);

    mocks.paymentAggregate.mockResolvedValue({
      _sum: { amount: 25000 },
    });

    mocks.garmentFindMany.mockResolvedValue([
      {
        id: "garment-1",
        status: "PICKED_UP",
        orderId: "order-1",
        pickedUpAt: new Date("2026-09-10T10:00:00.000Z"),
        createdAt: new Date("2026-09-05T10:00:00.000Z"),
      },
      {
        id: "garment-2",
        status: "READY",
        orderId: "order-2",
        pickedUpAt: null,
        createdAt: new Date("2026-09-06T10:00:00.000Z"),
      },
    ]);

    mocks.orderCount
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(2);
    mocks.orderAggregate.mockResolvedValueOnce({ _sum: { orderTotal: 538156 } });

    const result = await getDashboardReport(
      {
        businessId: "business-1",
        branchId: "branch-1",
        userId: "user-1",
      },
      { from, to },
    );

    expect(result.orders).toEqual({
      total: 12,
      orderValue: 538156,
      completed: 8,
      cancelled: 2,
      completionRate: 80,
    });
    expect(result.invoices.total).toBe(2);
    expect(result.invoices.totalAmount).toBe(600000);
    expect(result.invoices.collectedAmount).toBe(425000);
    expect(result.invoices.outstandingAmount).toBe(175000);
    expect(result.invoices.collectionRate).toBeCloseTo(70.8333, 3);

    expect(result.invoices.collectionStatement[0]).toMatchObject({
      invoiceId: "invoice-1",
      collected: 325000,
      outstanding: 175000,
    });

    expect(result.invoices.outstandingByYearMonth).toEqual({
      "2026": {
        September: {
          invoiceCount: 1,
          outstandingAmount: 175000,
          invoices: [
            {
              invoiceId: "invoice-1",
              invoiceNumber: "000001",
              amount: 500000,
              outstanding: 175000,
              date: new Date("2026-09-05T10:00:00.000Z"),
            },
          ],
        },
      },
    });

    expect(result.pickup).toEqual({
      pickedUpCount: 1,
      unpickedCount: 1,
      totalGarments: 2,
    });

    expect(result.payments).toEqual({
      received: 500000,
      accountCredits: 0,
      accountApplied: 0,
      refunded: 25000,
      netReceived: 475000,
      byMethod: { CASH: 350000, POS: 50000, TRANSFER: 100000, PAY_FROM_ACCOUNT: 0 },
    });
    expect(result.expenses).toEqual({
      total: 70000,
      items: [{ id: "expense-1", description: "Detergent", category: "INVENTORY", incurredAt: new Date("2026-09-08T10:00:00.000Z"), amount: 70000, reference: "SUP-77", note: "Bulk detergent" }],
    });
    expect(mocks.paymentFindMany).toHaveBeenNthCalledWith(2, {
      where: { businessId: "business-1", branchId: "branch-1", status: "POSTED", createdAt: { gte: from, lte: to } },
      select: { amount: true, type: true, method: true },
    });
    expect(mocks.expenseFindMany).toHaveBeenCalledWith({
      where: { businessId: "business-1", branchId: "branch-1", status: "APPROVED", recognizedAt: { not: null, gte: from, lte: to } },
      select: { id: true, description: true, category: true, incurredAt: true, amount: true, reference: true, note: true },
      orderBy: { recognizedAt: "desc" },
    });
  });

  it("counts customer-account funding as received cash and excludes account-funded settlements", async () => {
    mocks.paymentFindMany.mockResolvedValue([
      { amount: 40000, type: "PAYMENT", method: "CASH" },
      { amount: 25000, type: "PAYMENT", method: "PAY_FROM_ACCOUNT" },
      { amount: 5000, type: "REFUND", method: "CASH" },
    ]);
    mocks.accountCreditFindMany.mockResolvedValue([{ amount: 30000 }]);

    const result = await getDashboardReport(
      { businessId: "business-1", branchId: "branch-1", userId: "user-1" },
      { from, to },
    );

    expect(result.payments).toEqual({
      received: 70000,
      accountCredits: 30000,
      accountApplied: 25000,
      refunded: 5000,
      netReceived: 65000,
      byMethod: { CASH: 40000, POS: 0, TRANSFER: 0, PAY_FROM_ACCOUNT: 0 },
    });
  });

  it("excludes void invoices from collection reporting", async () => {
    mocks.invoiceFindMany.mockResolvedValue([
      {
        id: "issued",
        invoiceNumber: "000001",
        totalAmount: 100000,
        createdAt: from,
        status: "ISSUED",
        orderId: "order-1",
      },
    ]);

    const result = await getDashboardReport(
      {
        businessId: "business-1",
        branchId: "branch-1",
        userId: "user-1",
      },
      { from, to },
    );

    expect(mocks.invoiceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: "business-1",
          branchId: "branch-1",
          status: "ISSUED",
          createdAt: {
            gte: from,
            lte: to,
          },
        }),
      }),
    );

    expect(result.invoices.total).toBe(1);
  });

  it("uses tenant and branch scope for every report query", async () => {
    await getDashboardReport(
      {
        businessId: "business-2",
        branchId: "branch-9",
        userId: "user-9",
      },
      {},
    );

    expect(mocks.orderCount).toHaveBeenCalledWith({
      where: {
        businessId: "business-2",
        branchId: "branch-9",
      },
    });

    expect(mocks.invoiceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          businessId: "business-2",
          branchId: "branch-9",
          status: "ISSUED",
        },
      }),
    );

    expect(mocks.customerCount).toHaveBeenCalledWith({
      where: {
        businessId: "business-2",
        isActive: true,
        OR: [
          { ownerBranchId: { in: ["branch-9"] } },
          { id: { in: [] } },
        ],
      },
    });

    const visibleInventoryItemFilter = {
      is: {
        OR: [
          { ownerBranchId: null },
          { ownerBranchId: { in: ["branch-9"] } },
          { id: { in: [] } },
        ],
      },
    };

    expect(mocks.inventoryStockCount).toHaveBeenCalledWith({
      where: {
        businessId: "business-2",
        branchId: "branch-9",
        inventoryItem: visibleInventoryItemFilter,
      },
    });

    expect(mocks.inventoryMovementCount).toHaveBeenCalledWith({
      where: {
        businessId: "business-2",
        branchId: "branch-9",
        inventoryItem: visibleInventoryItemFilter,
      },
    });
  });

  it("does not count a pickup outside the selected pickup period", async () => {
    mocks.garmentFindMany.mockResolvedValue([
      {
        id: "garment-1",
        status: "PICKED_UP",
        orderId: "order-1",
        pickedUpAt: new Date("2026-10-01T10:00:00.000Z"),
        createdAt: new Date("2026-09-05T10:00:00.000Z"),
      },
    ]);

    const result = await getDashboardReport(
      {
        businessId: "business-1",
        branchId: "branch-1",
        userId: "user-1",
      },
      { from, to },
    );

    expect(result.pickup.pickedUpCount).toBe(0);
    expect(result.pickup.unpickedCount).toBe(0);
    expect(result.pickup.totalGarments).toBe(1);
  });
});
