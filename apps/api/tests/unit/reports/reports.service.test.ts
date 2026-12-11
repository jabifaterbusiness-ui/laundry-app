import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  orderCount: vi.fn(),
  orderAggregate: vi.fn(),
  businessFindUnique: vi.fn(),
  invoiceFindMany: vi.fn(),
  paymentFindMany: vi.fn(),
  expenseFindMany: vi.fn(),
  paymentAggregate: vi.fn(),
  paymentCount: vi.fn(),
  customerCount: vi.fn(),
  branchResourceShareFindMany: vi.fn(),
  inventoryStockCount: vi.fn(),
  inventoryMovementCount: vi.fn(),
  garmentFindMany: vi.fn(),
  garmentCount: vi.fn(),
}));

vi.mock("../../../src/lib/prisma.js", () => ({
  prisma: {
    business: { findUnique: mocks.businessFindUnique },
    order: {
      count: mocks.orderCount,
      aggregate: mocks.orderAggregate,
    },
    invoice: { findMany: mocks.invoiceFindMany },
    expense: { findMany: mocks.expenseFindMany },
    payment: {
      findMany: mocks.paymentFindMany,
      aggregate: mocks.paymentAggregate,
      count: mocks.paymentCount,
    },
    customer: { count: mocks.customerCount },
    branchResourceShare: { findMany: mocks.branchResourceShareFindMany },
    inventoryStock: { count: mocks.inventoryStockCount },
    inventoryMovement: { count: mocks.inventoryMovementCount },
    garment: { findMany: mocks.garmentFindMany, count: mocks.garmentCount },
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
    mocks.expenseFindMany.mockResolvedValue([]);
    mocks.paymentAggregate.mockResolvedValue({
      _sum: { amount: null },
    });
    mocks.customerCount.mockResolvedValue(40);
    mocks.branchResourceShareFindMany.mockResolvedValue([]);
    mocks.inventoryStockCount.mockResolvedValue(8);
    mocks.inventoryMovementCount.mockResolvedValue(20);
    mocks.garmentFindMany.mockResolvedValue([]);
    mocks.paymentCount.mockResolvedValue(0);
    mocks.garmentCount.mockResolvedValue(0);
  });

  it("reports payment and pickup events recorded today in the active branch", async () => {
    mocks.paymentCount.mockResolvedValue(3);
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
      transactionCount: 3,
      amountReceived: 85000,
      refundAmount: 5000,
      netCollected: 80000,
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

    mocks.paymentFindMany.mockResolvedValue([
      {
        invoiceId: "invoice-1",
        amount: 350000,
        type: "PAYMENT",
        method: "CASH",
      },
      {
        invoiceId: "invoice-1",
        amount: 25000,
        type: "REFUND",
        method: "CASH",
      },
      {
        invoiceId: "invoice-2",
        amount: 100000,
        type: "PAYMENT",
        method: "TRANSFER",
      },
    ]);
    mocks.expenseFindMany.mockResolvedValue([
      {
        id: "expense-1",
        category: "RENT",
        description: "Shop rent",
        amount: 45000,
        incurredAt: from,
        recognizedAt: from,
        reference: "RENT-001",
        note: "Receipt ref: RENT-001",
      },
    ]);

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

    const result = await getDashboardReport(
      {
        businessId: "business-1",
        branchId: "branch-1",
        userId: "user-1",
      },
      { from, to },
    );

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
      received: 450000,
      refunded: 25000,
      netReceived: 425000,
      byMethod: {
        CASH: 350000,
        POS: 0,
        TRANSFER: 100000,
        PAY_FROM_ACCOUNT: 0,
      },
    });
    expect(result.expenses).toEqual({
      total: 45000,
      items: [{
        id: "expense-1",
        category: "RENT",
        description: "Shop rent",
        amount: 45000,
        incurredAt: from,
        recognizedAt: from,
        reference: "RENT-001",
        note: "Receipt ref: RENT-001",
      }],
    });

    expect(mocks.paymentFindMany).toHaveBeenCalledTimes(2);
    expect(mocks.paymentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: "business-1",
          branchId: "branch-1",
          invoiceId: { in: ["invoice-1", "invoice-2"] },
          status: "POSTED",
          createdAt: { lte: to },
        }),
      }),
    );
    expect(mocks.paymentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: "business-1",
          branchId: "branch-1",
          type: "PAYMENT",
          status: "POSTED",
          createdAt: { gte: from, lte: to },
        }),
      }),
    );
  });

  it("includes payments received in the selected period even when the invoice was created earlier", async () => {
    mocks.invoiceFindMany.mockResolvedValue([]);
    mocks.paymentFindMany.mockResolvedValue([
      { amount: 27500, method: "POS", type: "PAYMENT" },
    ]);

    const result = await getDashboardReport(
      { businessId: "business-1", branchId: "branch-1", userId: "user-1" },
      { from, to },
    );

    expect(result.invoices.total).toBe(0);
    expect(result.payments.received).toBe(27500);
    expect(result.payments.byMethod.POS).toBe(27500);
    expect(mocks.paymentFindMany).toHaveBeenCalledWith({
      where: {
        businessId: "business-1",
        branchId: "branch-1",
        status: "POSTED",
        type: "PAYMENT",
        createdAt: { gte: from, lte: to },
      },
      select: { amount: true, method: true, type: true },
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
