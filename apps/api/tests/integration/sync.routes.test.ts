import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    refreshToken: { findFirst: vi.fn().mockResolvedValue({ id: "session-test" }) },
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
    $transaction: vi.fn(),
    offlineSyncOperation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    customer: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    branchResourceShare: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    branch: {
      findFirst: vi.fn(),
    },
    business: {
      findFirst: vi.fn().mockResolvedValue({ id: "biz-A" }),
    },
    user: {
      findFirst: vi.fn(),
      findUnique: vi.fn().mockResolvedValue({ isActive: true, deletedAt: null }),
    },
    userBranch: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock("../../src/lib/audit.js", () => ({
  recordAuditEvent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../src/modules/permissions/permissions.service.js", () => ({
  hasPermission: vi.fn().mockResolvedValue(true),
}));

import { prisma } from "../../src/lib/prisma.js";
import { recordAuditEvent } from "../../src/lib/audit.js";
import { hasPermission } from "../../src/modules/permissions/permissions.service.js";
import { createApp } from "../../src/app.js";

const offlineSyncFindFirst = vi.mocked(prisma.offlineSyncOperation.findFirst);
const offlineSyncFindMany = vi.mocked(prisma.offlineSyncOperation.findMany);
const offlineSyncCount = vi.mocked(prisma.offlineSyncOperation.count);
const offlineSyncCreate = vi.mocked(prisma.offlineSyncOperation.create);
const offlineSyncUpdateMany = vi.mocked(
  prisma.offlineSyncOperation.updateMany,
);
const offlineSyncFindUniqueOrThrow = vi.mocked(
  prisma.offlineSyncOperation.findUniqueOrThrow,
);
const offlineSyncUpdate = vi.mocked(prisma.offlineSyncOperation.update);
const customerFindMany = vi.mocked(prisma.customer.findMany);
const customerCreate = vi.mocked(prisma.customer.create);
const branchFindFirst = vi.mocked(prisma.branch.findFirst);
const userFindFirst = vi.mocked(prisma.user.findFirst);

function tokenFor(
  role: string,
  businessId: string | null,
  userId = "user-1",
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

const OWNER_A = tokenFor("BUSINESS_OWNER", "biz-A");
const OWNER_A_OTHER_USER = tokenFor("BUSINESS_OWNER", "biz-A", "user-owner-a2");
const STAFF_A = tokenFor("STAFF", "biz-A", "user-staff-a");
const OWNER_B = tokenFor("BUSINESS_OWNER", "biz-B", "user-owner-b");
const PLATFORM_ADMIN = tokenFor("PLATFORM_ADMIN", null, "user-admin");

const BRANCH_A = "33333333-3333-3333-3333-333333333333";
const BRANCH_B = "44444444-4444-4444-4444-444444444444";

const OPERATION_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const OPERATION_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

const CUSTOMER_A = "55555555-5555-5555-5555-555555555555";
const ORDER_A = "66666666-6666-6666-6666-666666666666";
const SERVICE_A = "77777777-7777-7777-7777-777777777777";

const app = createApp();

function allowBranch(
  userId: string,
  branchId: string,
  businessId: string,
) {
  branchFindFirst.mockResolvedValue({
    id: branchId,
    businessId,
  } as never);

  vi.mocked(prisma.userBranch.findUnique).mockResolvedValue({
    userId,
    branchId,
    user: { isActive: true, deletedAt: null },
    branch: {
      id: branchId,
      businessId,
      name: "Main Branch",
      business: { isActive: true },
    },
  } as never);
}

function mockContext(
  userId: string,
  branchId: string,
  businessId: string,
) {
  allowBranch(userId, branchId, businessId);

  userFindFirst.mockResolvedValue({
    id: userId,
    businessId,
  } as never);
}

function mockTransaction() {
  vi.mocked(prisma.$transaction).mockImplementation(
    async (callback) => callback(prisma as never),
  );
}

const customerCreatePayload = {
  name: "John Doe",
  phone: "08012345678",
};

const orderCreatePayload = {
  customerId: CUSTOMER_A,
  items: [
    {
      serviceId: SERVICE_A,
      quantity: 1,
    },
  ],
};

const operationFixture = {
  id: OPERATION_A,
  businessId: "biz-A",
  branchId: BRANCH_A,
  actorUserId: "user-1",
  clientOperationId: "client-op-001",
  operationType: "CUSTOMER_CREATE",
  status: "PENDING",
  payloadVersion: 1,
  payload: customerCreatePayload,
  attemptCount: 0,
  lastAttemptAt: null,
  processedAt: null,
  conflictReason: null,
  lastError: null,
  correlationId: "corr-001",
  createdAt: new Date("2026-09-07T10:00:00.000Z"),
  updatedAt: new Date("2026-09-07T10:00:00.000Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ isActive: true, deletedAt: null } as never);
  mockTransaction();
  vi.mocked(prisma.business.findFirst).mockResolvedValue({ id: "biz-A" } as never);

  vi.mocked(prisma.userBranch.findUnique).mockResolvedValue({
    userId: "user-1",
    branchId: BRANCH_A,
    user: { isActive: true, deletedAt: null },
    branch: {
      id: BRANCH_A,
      businessId: "biz-A",
      name: "Main Branch",
      business: { isActive: true },
    },
  } as never);

  branchFindFirst.mockResolvedValue({
    id: BRANCH_A,
    businessId: "biz-A",
  } as never);

  userFindFirst.mockResolvedValue({
    id: "user-1",
    businessId: "biz-A",
  } as never);

  vi.mocked(hasPermission).mockResolvedValue(true);
});

describe("Sync routes - authentication", () => {
  it("rejects an unauthenticated enqueue request", async () => {
    const res = await request(app)
      .post("/api/v1/sync")
      .set("X-Branch-Id", BRANCH_A)
      .send({
        clientOperationId: "client-auth-001",
        operationType: "CUSTOMER_CREATE",
        payload: customerCreatePayload,
      });

    expect(res.status).toBe(401);
  });

  it("rejects PLATFORM_ADMIN because it has no business context", async () => {
    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${PLATFORM_ADMIN}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(403);
  });
});

describe("Sync routes - branch context", () => {
  it("rejects a request without X-Branch-Id", async () => {
    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`);

    expect(res.status).toBe(400);
  });

  it("rejects a branch the authenticated user is not a member of", async () => {
    vi.mocked(prisma.userBranch.findUnique).mockResolvedValue(null);

    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(403);
  });

  it("rejects a branch belonging to another business", async () => {
    vi.mocked(prisma.userBranch.findUnique).mockResolvedValue({
      userId: "user-1",
      branchId: BRANCH_B,
      user: { isActive: true, deletedAt: null },
      branch: {
        id: BRANCH_B,
        businessId: "biz-B",
        name: "Other Business Branch",
        business: { isActive: true },
      },
    } as never);

    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_B);

    expect(res.status).toBe(403);
  });

  it("rejects branch-scoped requests and replay after user revocation", async () => {
    userFindFirst.mockResolvedValue(null);
    vi.mocked(prisma.userBranch.findUnique).mockResolvedValue({
      userId: "user-1",
      branchId: BRANCH_A,
      user: { isActive: false, deletedAt: null },
      branch: { id: BRANCH_A, businessId: "biz-A", business: { isActive: true } },
    } as never);

    const res = await request(app)
      .post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe("This account is no longer active");
    expect(offlineSyncFindFirst).not.toHaveBeenCalled();
  });

  it("rejects branch-scoped requests when the business is suspended", async () => {
    vi.mocked(prisma.business.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userBranch.findUnique).mockResolvedValue({
      userId: "user-1",
      branchId: BRANCH_A,
      user: { isActive: true, deletedAt: null },
      branch: { id: BRANCH_A, businessId: "biz-A", business: { isActive: false } },
    } as never);

    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe("This business account is inactive, archived, or temporarily suspended. Contact the platform administrator.");
  });

  it("rejects replay when the business is suspended before loading the operation", async () => {
    vi.mocked(prisma.business.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userBranch.findUnique).mockResolvedValue({
      userId: "user-1",
      branchId: BRANCH_A,
      user: { isActive: true, deletedAt: null },
      branch: { id: BRANCH_A, businessId: "biz-A", business: { isActive: false } },
    } as never);

    const res = await request(app)
      .post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe("This business account is inactive, archived, or temporarily suspended. Contact the platform administrator.");
    expect(offlineSyncFindFirst).not.toHaveBeenCalled();
  });
});

describe("Sync routes - enqueue", () => {
  it("enqueues a valid CUSTOMER_CREATE operation", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    offlineSyncFindFirst.mockResolvedValue(null);
    offlineSyncCreate.mockResolvedValue(operationFixture as never);

    const res = await request(app)
      .post("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .send({
        clientOperationId: "client-op-001",
        operationType: "CUSTOMER_CREATE",
        payload: customerCreatePayload,
        correlationId: "corr-001",
      });

    expect(res.status).toBe(201);
    expect(res.body.id).toBe(OPERATION_A);
    expect(res.body.status).toBe("PENDING");

    expect(offlineSyncCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          businessId: "biz-A",
          branchId: BRANCH_A,
          actorUserId: "user-1",
          clientOperationId: "client-op-001",
          operationType: "CUSTOMER_CREATE",
          status: "PENDING",
        }),
      }),
    );

    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "sync.operation_queued",
        entityType: "OfflineSyncOperation",
        entityId: OPERATION_A,
        businessId: "biz-A",
        branchId: BRANCH_A,
        actorUserId: "user-1",
      }),
    );
  });

  it("accepts offline order color selections through the admission contract", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");
    offlineSyncFindFirst.mockResolvedValue(null);
    offlineSyncCreate.mockResolvedValue(operationFixture as never);

    const payload = {
      customerId: CUSTOMER_A,
      items: [{ serviceId: SERVICE_A, quantity: 2, colors: ["Blue", "White"] }],
    };
    const res = await request(app)
      .post("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .send({
        clientOperationId: "client-order-colors",
        operationType: "ORDER_CREATE",
        payload,
      });

    expect(res.status).toBe(201);
    expect(offlineSyncCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ payload }),
      }),
    );
  });

  it("rejects an invalid payload", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    const res = await request(app)
      .post("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .send({
        clientOperationId: "client-invalid-001",
        operationType: "CUSTOMER_CREATE",
        payload: {
          name: "",
          phone: "123",
        },
      });

    expect(res.status).toBe(422);
    expect(offlineSyncCreate).not.toHaveBeenCalled();
  });

  it("rejects an unauthorized offline operation", async () => {
    mockContext("user-staff-a", BRANCH_A, "biz-A");
    vi.mocked(hasPermission).mockResolvedValue(false);

    const res = await request(app)
      .post("/api/v1/sync")
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .send({
        clientOperationId: "client-denied-001",
        operationType: "ORDER_CREATE",
        payload: orderCreatePayload,
      });

    expect(res.status).toBe(403);
    expect(offlineSyncCreate).not.toHaveBeenCalled();
  });

  it("returns the existing operation for an idempotent duplicate", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    offlineSyncFindFirst.mockResolvedValue(operationFixture as never);

    const res = await request(app)
      .post("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .send({
        clientOperationId: "client-op-001",
        operationType: "CUSTOMER_CREATE",
        payload: {
          phone: "08012345678",
          name: "John Doe",
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.id).toBe(OPERATION_A);
    expect(offlineSyncCreate).not.toHaveBeenCalled();
  });
});

describe("Sync routes - list", () => {
  it("lists only operations for the authenticated branch", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    offlineSyncFindMany.mockResolvedValue([operationFixture] as never);
    offlineSyncCount.mockResolvedValue(1);

    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({
        page: 1,
        pageSize: 25,
      });

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination.total).toBe(1);

    expect(offlineSyncFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: "biz-A",
          branchId: BRANCH_A,
          actorUserId: "user-1",
          operationType: {
            in: [
              "ORDER_CREATE",
              "ORDER_UPDATE",
              "CUSTOMER_CREATE",
              "CUSTOMER_UPDATE",
            ],
          },
        }),
      }),
    );
  });

  it("lists only order operations for an order-only viewer", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    vi.mocked(hasPermission).mockImplementation(
      async (_userId, _businessId, _role, permission) =>
        permission === "orders.view",
    );

    offlineSyncFindMany.mockResolvedValue([] as never);
    offlineSyncCount.mockResolvedValue(0);

    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(200);
    expect(offlineSyncFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: "biz-A",
          branchId: BRANCH_A,
          actorUserId: "user-1",
          operationType: { in: ["ORDER_CREATE", "ORDER_UPDATE"] },
        }),
      }),
    );
    expect(hasPermission).toHaveBeenCalledWith(
      "user-1", "biz-A", "BUSINESS_OWNER", "orders.view",
    );
    expect(hasPermission).toHaveBeenCalledWith(
      "user-1", "biz-A", "BUSINESS_OWNER", "customers.view",
    );
  });

  it("lists only customer operations for a customer-only viewer", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    vi.mocked(hasPermission).mockImplementation(
      async (_userId, _businessId, _role, permission) =>
        permission === "customers.view",
    );

    offlineSyncFindMany.mockResolvedValue([] as never);
    offlineSyncCount.mockResolvedValue(0);

    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(200);
    expect(offlineSyncFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: "biz-A",
          branchId: BRANCH_A,
          actorUserId: "user-1",
          operationType: {
            in: ["CUSTOMER_CREATE", "CUSTOMER_UPDATE"],
          },
        }),
      }),
    );
    expect(hasPermission).toHaveBeenCalledWith(
      "user-1", "biz-A", "BUSINESS_OWNER", "orders.view",
    );
    expect(hasPermission).toHaveBeenCalledWith(
      "user-1", "biz-A", "BUSINESS_OWNER", "customers.view",
    );
  });

  it("supports status filtering", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    offlineSyncFindMany.mockResolvedValue([] as never);
    offlineSyncCount.mockResolvedValue(0);

    const res = await request(app)
      .get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A)
      .query({
        status: "CONFLICT",
        page: 1,
        pageSize: 10,
      });

    expect(res.status).toBe(200);

    expect(offlineSyncFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          businessId: "biz-A",
          branchId: BRANCH_A,
          actorUserId: "user-1",
          operationType: {
            in: [
              "ORDER_CREATE",
              "ORDER_UPDATE",
              "CUSTOMER_CREATE",
              "CUSTOMER_UPDATE",
            ],
          },
          status: "CONFLICT",
        },
      }),
    );
  });

  it("does not include customer operations in a list when the requester only has orders.view", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");
    vi.mocked(hasPermission).mockImplementation(async (_user, _business, _role, permission) => permission === "orders.view");
    offlineSyncFindMany.mockResolvedValue([] as never);
    offlineSyncCount.mockResolvedValue(0);
    const res = await request(app).get("/api/v1/sync")
      .set("Authorization", `Bearer ${OWNER_A}`).set("X-Branch-Id", BRANCH_A);
    expect(res.status).toBe(200);
    expect(res.body.pagination.total).toBe(0);
    expect(offlineSyncFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        actorUserId: "user-1",
        operationType: { in: ["ORDER_CREATE", "ORDER_UPDATE"] },
      }),
    }));
    expect(offlineSyncCount).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        actorUserId: "user-1",
        operationType: { in: ["ORDER_CREATE", "ORDER_UPDATE"] },
      }),
    }));
  });
});

describe("Sync routes - get one", () => {
  it("returns an operation in the authenticated business and branch", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    offlineSyncFindFirst.mockResolvedValue(operationFixture as never);

    const res = await request(app)
      .get(`/api/v1/sync/${OPERATION_A}`)
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(OPERATION_A);
  });

  it("does not expose an operation from another business or branch", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    offlineSyncFindFirst.mockResolvedValue(null);

    const res = await request(app)
      .get(`/api/v1/sync/${OPERATION_B}`)
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(404);

    expect(offlineSyncFindFirst).toHaveBeenCalledWith({
      where: {
        id: OPERATION_B,
        businessId: "biz-A",
        branchId: BRANCH_A,
        actorUserId: "user-1",
      },
    });
  });

  it("does not return a customer payload when customers.view is revoked", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");
    vi.mocked(hasPermission).mockImplementation(async (_user, _business, _role, permission) => permission === "orders.view");
    offlineSyncFindFirst.mockResolvedValue({ ...operationFixture, payload: customerCreatePayload } as never);
    const res = await request(app).get(`/api/v1/sync/${OPERATION_A}`)
      .set("Authorization", `Bearer ${OWNER_A}`).set("X-Branch-Id", BRANCH_A);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("private");
  });

  it("does not allow a different same-business actor to read an operation", async () => {
    mockContext("user-owner-a2", BRANCH_A, "biz-A");
    offlineSyncFindFirst.mockResolvedValue(operationFixture as never);
    const res = await request(app).get(`/api/v1/sync/${OPERATION_A}`)
      .set("Authorization", `Bearer ${OWNER_A_OTHER_USER}`).set("X-Branch-Id", BRANCH_A);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("John Doe");
    expect(offlineSyncFindFirst).toHaveBeenCalledWith({
      where: { id: OPERATION_A, businessId: "biz-A", branchId: BRANCH_A, actorUserId: "user-owner-a2" },
    });
  });
});


describe("Sync routes - replay", () => {
  it("replays a pending operation and returns APPLIED", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    const appliedOperation = {
      ...operationFixture,
      status: "APPLIED",
      attemptCount: 1,
      lastAttemptAt: new Date("2026-09-07T10:05:00.000Z"),
      processedAt: new Date("2026-09-07T10:05:01.000Z"),
      updatedAt: new Date("2026-09-07T10:05:01.000Z"),
    };

    offlineSyncFindFirst.mockResolvedValue(operationFixture as never);
    offlineSyncUpdateMany.mockResolvedValue({ count: 1 } as never);
    offlineSyncFindUniqueOrThrow.mockResolvedValue(
      operationFixture as never,
    );
    customerFindMany.mockResolvedValue([] as never);
    customerCreate.mockResolvedValue({
      id: CUSTOMER_A,
      businessId: "biz-A",
      name: customerCreatePayload.name,
      phone: customerCreatePayload.phone,
    } as never);
    offlineSyncUpdate.mockResolvedValue(appliedOperation as never);

    const res = await request(app)
      .post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("APPLIED");
    expect(res.body.operation.id).toBe(OPERATION_A);
    expect(res.body.operation.status).toBe("APPLIED");

    expect(offlineSyncUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: OPERATION_A,
          businessId: "biz-A",
          branchId: BRANCH_A,
          status: "PENDING",
        }),
        data: expect.objectContaining({
          status: "PROCESSING",
        }),
      }),
    );

    expect(customerCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          businessId: "biz-A",
          name: "John Doe",
          phone: "08012345678",
        }),
      }),
    );
  });

  it("returns APPLIED without replaying an already-applied operation", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    const appliedOperation = {
      ...operationFixture,
      status: "APPLIED",
      processedAt: new Date("2026-09-07T10:05:00.000Z"),
    };

    offlineSyncFindFirst.mockResolvedValue(appliedOperation as never);

    const res = await request(app)
      .post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("APPLIED");
    expect(res.body.operation.id).toBe(OPERATION_A);
    expect(res.body.operation.status).toBe("APPLIED");

    expect(offlineSyncUpdateMany).not.toHaveBeenCalled();
    expect(customerCreate).not.toHaveBeenCalled();
  });

  it("denies an applied operation after its current category permission is revoked", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");
    const applied = { ...operationFixture, status: "APPLIED", resultId: CUSTOMER_A };
    offlineSyncFindFirst.mockResolvedValue(applied as never);
    vi.mocked(hasPermission).mockResolvedValue(false);
    const res = await request(app).post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`).set("X-Branch-Id", BRANCH_A);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain("John Doe");
    expect(offlineSyncUpdate).not.toHaveBeenCalled();
    expect(offlineSyncUpdateMany).not.toHaveBeenCalled();
  });

  it("allows the original actor again after the applied operation permission is restored", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");
    const applied = { ...operationFixture, status: "APPLIED", resultId: CUSTOMER_A };
    offlineSyncFindFirst.mockResolvedValue(applied as never);
    vi.mocked(hasPermission).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const denied = await request(app).post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`).set("X-Branch-Id", BRANCH_A);
    const allowed = await request(app).post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`).set("X-Branch-Id", BRANCH_A);
    expect(denied.status).toBe(403);
    expect(allowed.status).toBe(200);
    expect(allowed.body.status).toBe("APPLIED");
    expect(allowed.body.alreadyApplied).toBe(true);
    expect(offlineSyncUpdate).not.toHaveBeenCalled();
    expect(offlineSyncUpdateMany).not.toHaveBeenCalled();
  });

  it("rejects replay when the actor lacks the operation permission", async () => {
    mockContext("user-staff-a", BRANCH_A, "biz-A");
    vi.mocked(hasPermission).mockResolvedValue(false);
    offlineSyncFindFirst.mockResolvedValue({ ...operationFixture, actorUserId: "user-staff-a" } as never);

    const res = await request(app)
      .post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${STAFF_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(403);
    expect(offlineSyncUpdateMany).not.toHaveBeenCalled();
  });

  it("rejects replay by another authenticated user in the same business and branch", async () => {
    mockContext("user-owner-a2", BRANCH_A, "biz-A");
    offlineSyncFindFirst.mockResolvedValue(operationFixture as never);

    const res = await request(app)
      .post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A_OTHER_USER}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(404);
    expect(res.body.error.message).toBe("Sync operation not found");
    expect(offlineSyncUpdateMany).not.toHaveBeenCalled();
    expect(customerCreate).not.toHaveBeenCalled();
  });

  it("does not replay an operation from another business or branch", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");
    offlineSyncFindFirst.mockResolvedValue(null);

    const res = await request(app)
      .post(`/api/v1/sync/${OPERATION_B}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(404);

    expect(offlineSyncFindFirst).toHaveBeenCalledWith({
      where: {
        id: OPERATION_B,
        businessId: "biz-A",
        branchId: BRANCH_A,
        actorUserId: "user-1",
      },
      select: {
        actorUserId: true,
        operationType: true,
        payload: true,
        status: true,
      },
    });
  });

  it("returns CONFLICT when replay detects a duplicate customer", async () => {
    mockContext("user-1", BRANCH_A, "biz-A");

    const conflictOperation = {
      ...operationFixture,
      status: "CONFLICT",
      attemptCount: 1,
      conflictReason: "A customer with this phone number already exists",
      lastError: null,
    };

    offlineSyncFindFirst.mockResolvedValue(operationFixture as never);
    offlineSyncUpdateMany.mockResolvedValue({ count: 1 } as never);
    offlineSyncFindUniqueOrThrow.mockResolvedValue(
      operationFixture as never,
    );

    customerFindMany.mockResolvedValue([
      {
        id: "existing-customer",
        name: "Existing Customer",
        phone: customerCreatePayload.phone,
      },
    ] as never);

    offlineSyncUpdate.mockResolvedValue(conflictOperation as never);

    const res = await request(app)
      .post(`/api/v1/sync/${OPERATION_A}/replay`)
      .set("Authorization", `Bearer ${OWNER_A}`)
      .set("X-Branch-Id", BRANCH_A);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("CONFLICT");
    expect(res.body.operation.status).toBe("CONFLICT");
    expect(res.body.operation.conflictReason).toBe(
      "A customer with this phone number already exists",
    );

    expect(customerCreate).not.toHaveBeenCalled();
  });
});
