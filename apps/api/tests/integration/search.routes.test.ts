import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    refreshToken: { findFirst: vi.fn().mockResolvedValue({ id: "session-test" }) },
    user: { findUnique: vi.fn().mockResolvedValue({ isActive: true, deletedAt: null }) },
    platformConfig: {
      upsert: vi.fn().mockResolvedValue({
        id: "00000000-0000-4000-8000-000000000001",
        allowNewBusinessRegistration: true,
        maintenanceMode: false,
        whatsappMessagingEnabled: true,
        automatedNotificationsEnabled: true,
        offlineSyncEnabled: true,
        version: 1,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      }),
    },


    subscription: {
      findUnique: vi.fn().mockResolvedValue({
        id: "sub-test",
        businessId: "biz-A",
        plan: "MONTHLY",
        status: "ACTIVE",
        startsAt: new Date("2026-01-01T00:00:00.000Z"),
        endsAt: new Date("2099-01-01T00:00:00.000Z"),
      }),
    },
    customer: {
      findMany: vi.fn(),
    },
    branchResourceShare: { findMany: vi.fn().mockResolvedValue([]) },
    order: {
      findMany: vi.fn(),
    },
    invoice: {
      findMany: vi.fn(),
    },
    payment: { findMany: vi.fn() },
    branch: { findMany: vi.fn() },
    service: { findMany: vi.fn() },
    inventoryItem: { findMany: vi.fn() },
    inventoryMovement: { findMany: vi.fn() },
    userBranch: {
      findUnique: vi.fn(),
    },
    permission: {
      findUnique: vi.fn(),
    },
    businessRolePermission: {
      findUnique: vi.fn(),
    },
    userPermissionOverride: {
      findUnique: vi.fn(),
    },
  },
}));

import { prisma } from "../../src/lib/prisma.js";
import { createApp } from "../../src/app.js";

const customerFindMany = vi.mocked(prisma.customer.findMany);
const orderFindMany = vi.mocked(prisma.order.findMany);
const invoiceFindMany = vi.mocked(prisma.invoice.findMany);
const paymentFindMany = vi.mocked(prisma.payment.findMany);
const branchFindMany = vi.mocked(prisma.branch.findMany);
const serviceFindMany = vi.mocked(prisma.service.findMany);
const inventoryItemFindMany = vi.mocked(prisma.inventoryItem.findMany);
const inventoryMovementFindMany = vi.mocked(prisma.inventoryMovement.findMany);
const userBranchFindUnique = vi.mocked(prisma.userBranch.findUnique);
const findPermission = vi.mocked(prisma.permission.findUnique);
const findRoleOverride = vi.mocked(
  prisma.businessRolePermission.findUnique,
);
const findUserOverride = vi.mocked(
  prisma.userPermissionOverride.findUnique,
);

const BUSINESS_A = "biz-A";
const BRANCH_A = "33333333-3333-3333-3333-333333333333";
const USER_A = "user-staff-a";

function tokenFor(
  role: string,
  businessId: string | null,
  userId = USER_A,
) {
  return jwt.sign(
    {
      sub: userId,
      sid: "session-test",
      email: "user@example.com",
      role,
      securityRole: role,
      businessId,
    },
    process.env.JWT_ACCESS_SECRET as string,
    { expiresIn: "15m" },
  );
}

const STAFF_A = tokenFor("STAFF", BUSINESS_A);

const app = createApp();

function allowBranch(
  userId: string,
  branchId: string,
  businessId: string,
) {
  userBranchFindUnique.mockResolvedValue({
    userId,
    branchId,
    branch: {
      id: branchId,
      businessId,
      name: "Main Branch",
    },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();

  allowBranch(USER_A, BRANCH_A, BUSINESS_A);

  findPermission.mockImplementation(((args: {
    where: { code?: string };
  }) => {
    const code = args.where.code ?? "";
    const [module, action] = code.split(".");

    return Promise.resolve({
      id: `permission-${code}`,
      code,
      module,
      action,
      description: null,
      createdAt: new Date(),
    });
  }) as never);

  findRoleOverride.mockResolvedValue(null);
  findUserOverride.mockResolvedValue(null);

  customerFindMany.mockResolvedValue([]);
  orderFindMany.mockResolvedValue([]);
  invoiceFindMany.mockResolvedValue([]);
  paymentFindMany.mockResolvedValue([]);
  branchFindMany.mockResolvedValue([]);
  serviceFindMany.mockResolvedValue([]);
  inventoryItemFindMany.mockResolvedValue([]);
  inventoryMovementFindMany.mockResolvedValue([]);
});

describe("GET /api/v1/search", () => {
  it("requires authentication", async () => {
    const response = await request(app)
      .get("/api/v1/search")
      .set("X-Branch-Id", BRANCH_A)
      .query({ q: "John" });

    expect(response.status).toBe(401);
  });

  it("requires a branch context", async () => {
    const response = await request(app)
      .get("/api/v1/search")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .query({ q: "John" });

    expect(response.status).toBe(400);
  });

  it("validates the search query", async () => {
    const response = await request(app)
      .get("/api/v1/search")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({ q: "" });

    expect(response.status).toBe(422);
  });

  it("returns searchable results for an authorized staff user", async () => {
    findUserOverride.mockResolvedValue({ allowed: true } as never);

    customerFindMany.mockResolvedValue([
      {
        id: "customer-1",
        name: "John Doe",
        phone: "08012345678",
      },
    ] as never);

    orderFindMany.mockResolvedValue([
      {
        id: "order-1",
        orderNumber: "00001",
        status: "RECEIVED",
        customer: {
          name: "John Doe",
        },
      },
    ] as never);

    invoiceFindMany.mockResolvedValue([
      {
        id: "invoice-1",
        invoiceNumber: "INV-00001",
        status: "ISSUED",
        customerName: "John Doe",
      },
    ] as never);

    const response = await request(app)
      .get("/api/v1/search")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({ q: "John", limit: 10 });

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(3);
    expect(
      response.body.data.map(
        (result: { type: string }) => result.type,
      ),
    ).toEqual(["CUSTOMER", "ORDER", "INVOICE"]);
    expect(orderFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          {
            customer: {
              is: {
                businessId: BUSINESS_A,
                OR: [
                  { ownerBranchId: { in: [BRANCH_A] } },
                  { id: { in: [] } },
                ],
              },
            },
          },
        ]),
      }),
    }));
    expect(invoiceFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        order: {
          is: {
            businessId: BUSINESS_A,
            branchId: BRANCH_A,
            customer: {
              is: {
                businessId: BUSINESS_A,
                OR: [
                  { ownerBranchId: { in: [BRANCH_A] } },
                  { id: { in: [] } },
                ],
              },
            },
          },
        },
      }),
    }));
  });

  it("does not return modules denied by permission", async () => {
    findUserOverride.mockResolvedValue({ allowed: true } as never);

    findPermission.mockImplementation(((args: {
      where: { code?: string };
    }) => {
      const code = args.where.code ?? "";

      if (code === "invoices.view") {
        return Promise.resolve(null);
      }

      const [module, action] = code.split(".");

      return Promise.resolve({
        id: `permission-${code}`,
        code,
        module,
        action,
        description: null,
        createdAt: new Date(),
      });
    }) as never);

    customerFindMany.mockResolvedValue([
      {
        id: "customer-1",
        name: "John Doe",
        phone: "08012345678",
      },
    ] as never);

    orderFindMany.mockResolvedValue([
      {
        id: "order-1",
        orderNumber: "00001",
        status: "RECEIVED",
        customer: {
          name: "John Doe",
        },
      },
    ] as never);

    const response = await request(app)
      .get("/api/v1/search")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({ q: "John" });

    expect(response.status).toBe(200);

    expect(
      response.body.data.map(
        (result: { type: string }) => result.type,
      ),
    ).toEqual(["CUSTOMER", "ORDER"]);

    expect(invoiceFindMany).not.toHaveBeenCalled();
    expect(paymentFindMany).toHaveBeenCalled();
  });

  it("rejects a branch the authenticated user cannot access", async () => {
    userBranchFindUnique.mockResolvedValue(null);

    const response = await request(app)
      .get("/api/v1/search")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({ q: "John" });

    expect(response.status).toBe(403);
    expect(customerFindMany).not.toHaveBeenCalled();
    expect(orderFindMany).not.toHaveBeenCalled();
    expect(invoiceFindMany).not.toHaveBeenCalled();
    expect(paymentFindMany).not.toHaveBeenCalled();
    expect(branchFindMany).not.toHaveBeenCalled();
    expect(serviceFindMany).not.toHaveBeenCalled();
    expect(inventoryItemFindMany).not.toHaveBeenCalled();
    expect(inventoryMovementFindMany).not.toHaveBeenCalled();
  });

  it("returns permission-scoped records while retaining tenant and branch filters", async () => {
    findUserOverride.mockResolvedValue({ allowed: true } as never);
    paymentFindMany.mockResolvedValue([
      { id: "payment-1", reference: "TRX-8821", type: "PAYMENT", status: "POSTED", invoice: { invoiceNumber: "00001" } },
    ] as never);
    branchFindMany.mockResolvedValue([{ id: BRANCH_A, name: "Main Branch", isActive: true }] as never);

    const response = await request(app)
      .get("/api/v1/search")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({ q: "TRX 8821", limit: 20 });

    expect(response.status).toBe(200);
    expect(response.body.data).toContainEqual(expect.objectContaining({ type: "PAYMENT", id: "payment-1" }));
    expect(paymentFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: BUSINESS_A, branchId: BRANCH_A }),
    }));
    expect(branchFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: BUSINESS_A, userBranches: { some: { userId: USER_A } } }),
    }));
  });

  it("returns an older exact order reference ahead of recent descriptive matches through the route", async () => {
    findUserOverride.mockResolvedValue({ allowed: true } as never);
    const allRecentCandidates = Array.from({ length: 11 }, (_, index) => ({
      id: `recent-order-${index}`,
      orderNumber: `RECENT-${index}`,
      status: "RECEIVED",
      customer: { name: "Archive Desk 00042" },
    }));
    orderFindMany
      .mockResolvedValueOnce(allRecentCandidates.slice(0, 10) as never)
      .mockResolvedValueOnce([{
        id: "older-exact-order",
        orderNumber: "00042",
        status: "RECEIVED",
        customer: { name: "Older Customer" },
      }] as never);

    const response = await request(app)
      .get("/api/v1/search")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({ q: "00042", limit: 10 });

    expect(response.status).toBe(200);
    expect(allRecentCandidates).toHaveLength(11);
    expect(response.body.data).toHaveLength(10);
    expect(response.body.data[0]).toMatchObject({ type: "ORDER", id: "older-exact-order" });
    expect(response.body.data.filter((item: { id: string }) => item.id === "older-exact-order")).toHaveLength(1);
    const exactQuery = orderFindMany.mock.calls.find(([args]) => {
      const where = args?.where as unknown as { OR?: Array<Record<string, { equals?: string }>> };
      return where.OR?.some((clause) => Boolean(clause.orderNumber?.equals));
    });
    expect(exactQuery?.[0]).toEqual(expect.objectContaining({
      where: expect.objectContaining({ businessId: BUSINESS_A, branchId: BRANCH_A }),
      take: 10,
    }));
  });

  it("does not query any search category when the user has no view permissions", async () => {
    findUserOverride.mockResolvedValue(null);

    const response = await request(app)
      .get("/api/v1/search")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({ q: "secret reference" });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
    expect(customerFindMany).not.toHaveBeenCalled();
    expect(orderFindMany).not.toHaveBeenCalled();
    expect(invoiceFindMany).not.toHaveBeenCalled();
    expect(paymentFindMany).not.toHaveBeenCalled();
    expect(branchFindMany).not.toHaveBeenCalled();
    expect(serviceFindMany).not.toHaveBeenCalled();
    expect(inventoryItemFindMany).not.toHaveBeenCalled();
    expect(inventoryMovementFindMany).not.toHaveBeenCalled();
  });
});
