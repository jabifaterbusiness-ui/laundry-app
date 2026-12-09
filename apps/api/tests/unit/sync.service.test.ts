import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    offlineSyncOperation: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    branch: {
      findFirst: vi.fn(),
    },
    user: {
      findFirst: vi.fn(),
    },
  },
}));

vi.mock("../../src/modules/permissions/permissions.service.js", () => ({
  hasPermission: vi.fn().mockResolvedValue(true),
}));

vi.mock("../../src/lib/audit.js", () => ({
  recordAuditEvent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../src/modules/customers/customers.service.js", () => ({
  createCustomer: vi.fn(),
  findPossibleDuplicates: vi.fn(),
  updateCustomer: vi.fn(),
}));

vi.mock("../../src/modules/orders/orders.service.js", () => ({
  createOrder: vi.fn(),
  getOrderForBusiness: vi.fn(),
  transferOrder: vi.fn(),
  updateOrderStatus: vi.fn(),
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    ...prismaMock,
    $transaction: vi.fn(async (callback: (tx: typeof prismaMock) => unknown) =>
      callback(prismaMock),
    ),
  },
}));

import {
  enqueueSyncOperation,
  getSyncOperation,
  listSyncOperations,
  replaySyncOperation,
} from "../../src/modules/sync/sync.service.js";

import { hasPermission } from "../../src/modules/permissions/permissions.service.js";
import {
  createCustomer,
  findPossibleDuplicates,
  updateCustomer,
} from "../../src/modules/customers/customers.service.js";

import {
  createOrder,
  getOrderForBusiness,
  transferOrder,
  updateOrderStatus,
} from "../../src/modules/orders/orders.service.js";

const createCustomerMock = vi.mocked(createCustomer);
const findPossibleDuplicatesMock = vi.mocked(findPossibleDuplicates);
const updateCustomerMock = vi.mocked(updateCustomer);
const createOrderMock = vi.mocked(createOrder);
const getOrderForBusinessMock = vi.mocked(getOrderForBusiness);
const transferOrderMock = vi.mocked(transferOrder);
const updateOrderStatusMock = vi.mocked(updateOrderStatus);

import { AppError } from "../../src/middleware/error-handler.js";

const validPayloads = {
  ORDER_CREATE: {
    customerId: "550e8400-e29b-41d4-a716-446655440000",
    items: [
      {
        serviceId: "550e8400-e29b-41d4-a716-446655440001",
        quantity: 1,
        colors: ["White", "Blue"],
      },
    ],
    adjustments: [
      {
        adjustmentId: "550e8400-e29b-41d4-a716-446655440005",
        scope: "ITEMS",
        itemIndexes: [0],
      },
    ],
    taxRuleIds: ["550e8400-e29b-41d4-a716-446655440006"],
    expectedReadyAt: "2026-09-10T12:00:00.000Z",
  },
  ORDER_UPDATE: {
    action: "TRANSFER_CUSTOMER",
    orderId: "550e8400-e29b-41d4-a716-446655440002",
    customerId: "550e8400-e29b-41d4-a716-446655440003",
  },
  CUSTOMER_CREATE: {
    name: "Test Customer",
    phone: "08012345678",
  },
  CUSTOMER_UPDATE: {
    customerId: "550e8400-e29b-41d4-a716-446655440004",
    data: {
      name: "Updated Customer",
    },
  },
} as const;

const BUSINESS_A = "business-A";
const BUSINESS_B = "business-B";
const BRANCH_A = "branch-A";
const BRANCH_B = "branch-B";
const USER_A = "user-A";

const baseContext = {
  businessId: BUSINESS_A,
  branchId: BRANCH_A,
  actorUserId: USER_A,
  actorRole: "BUSINESS_OWNER" as const,
};

beforeEach(() => {
  vi.clearAllMocks();

  prismaMock.offlineSyncOperation.findFirst.mockReset();
  prismaMock.offlineSyncOperation.findMany.mockReset();
  prismaMock.offlineSyncOperation.count.mockReset();
  prismaMock.offlineSyncOperation.create.mockReset();
  prismaMock.offlineSyncOperation.updateMany.mockReset();
  prismaMock.offlineSyncOperation.update.mockReset();
  prismaMock.offlineSyncOperation.findUnique.mockReset();
  prismaMock.offlineSyncOperation.findUniqueOrThrow.mockReset();

  prismaMock.branch.findFirst.mockReset();
  prismaMock.user.findFirst.mockReset();

  vi.mocked(hasPermission).mockReset();
  vi.mocked(hasPermission).mockResolvedValue(true);

  vi.mocked(createCustomer).mockReset();
  vi.mocked(findPossibleDuplicates).mockReset();
  vi.mocked(updateCustomer).mockReset();
  vi.mocked(createOrder).mockReset();
  vi.mocked(transferOrder).mockReset();
  vi.mocked(updateOrderStatus).mockReset();

  prismaMock.branch.findFirst.mockResolvedValue({
    id: BRANCH_A,
  });

  prismaMock.user.findFirst.mockResolvedValue({
    id: USER_A,
  });
});

describe("enqueueSyncOperation", () => {
  it("creates a pending operation using authenticated business, branch and actor context", async () => {
    const operation = {
      id: "sync-1",
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      clientOperationId: "client-001",
      operationType: "ORDER_CREATE",
      status: "PENDING",
      payloadVersion: 1,
      payload: validPayloads.ORDER_CREATE,
    };

    prismaMock.offlineSyncOperation.create.mockResolvedValue(operation);

    const result = await enqueueSyncOperation({
      context: baseContext,
      clientOperationId: "client-001",
      operationType: "ORDER_CREATE",
      payload: validPayloads.ORDER_CREATE,
    });

    expect(result).toEqual(operation);
    expect(prismaMock.offlineSyncOperation.create).toHaveBeenCalledWith({
      data: {
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: USER_A,
        clientOperationId: "client-001",
        operationType: "ORDER_CREATE",
        payloadVersion: 1,
        payload: validPayloads.ORDER_CREATE,
        status: "PENDING",
        correlationId: null,
      },
    });
  });

  it.each([
    "ORDER_CREATE",
    "ORDER_UPDATE",
    "CUSTOMER_CREATE",
    "CUSTOMER_UPDATE",
  ] as const)("accepts the supported operation type %s", async (operationType) => {
    prismaMock.offlineSyncOperation.create.mockResolvedValue({
      id: "sync-supported",
      operationType,
      status: "PENDING",
    });

    await expect(
      enqueueSyncOperation({
        context: baseContext,
        clientOperationId: `client-${operationType}`,
        operationType,
        payload: validPayloads[operationType],
      }),
    ).resolves.toBeDefined();
  });

  it("returns the existing operation for a duplicate client operation id", async () => {
    const existing = {
      id: "sync-existing",
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      clientOperationId: "client-duplicate",
      operationType: "ORDER_CREATE",
      status: "APPLIED",
      payloadVersion: 1,
      payload: validPayloads.ORDER_CREATE,
    };

    prismaMock.offlineSyncOperation.create.mockRejectedValue(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(existing);

    const result = await enqueueSyncOperation({
      context: baseContext,
      clientOperationId: "client-duplicate",
      operationType: "ORDER_CREATE",
      payload: validPayloads.ORDER_CREATE,
    });

    expect(result).toEqual(existing);
    expect(prismaMock.offlineSyncOperation.findFirst).toHaveBeenCalledWith({
      where: {
        businessId: BUSINESS_A,
        clientOperationId: "client-duplicate",
      },
    });
  });

  it("rejects reuse of an idempotency key by a different actor", async () => {
    const existing = {
      id: "sync-existing",
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      clientOperationId: "client-duplicate",
      operationType: "ORDER_CREATE",
      status: "PENDING",
      payloadVersion: 1,
      payload: validPayloads.ORDER_CREATE,
    };

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(existing);
    prismaMock.user.findFirst.mockResolvedValue({ id: "user-B" });

    await expect(
      enqueueSyncOperation({
        context: { ...baseContext, actorUserId: "user-B" },
        clientOperationId: "client-duplicate",
        operationType: "ORDER_CREATE",
        payload: validPayloads.ORDER_CREATE,
      }),
    ).rejects.toThrow("Client operation ID is already used in this business");

    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it("rejects reuse of an idempotency key from a different branch", async () => {
    const existing = {
      id: "sync-existing",
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      clientOperationId: "client-duplicate",
      operationType: "ORDER_CREATE",
      status: "PENDING",
      payloadVersion: 1,
      payload: validPayloads.ORDER_CREATE,
    };

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(existing);
    prismaMock.branch.findFirst.mockResolvedValue({ id: "branch-B" });

    await expect(
      enqueueSyncOperation({
        context: { ...baseContext, branchId: "branch-B" },
        clientOperationId: "client-duplicate",
        operationType: "ORDER_CREATE",
        payload: validPayloads.ORDER_CREATE,
      }),
    ).rejects.toThrow("Client operation ID is already used in this business");

    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it("does not treat a duplicate from another business as the caller's operation", async () => {
    prismaMock.offlineSyncOperation.create.mockRejectedValue(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(null);

    await expect(
      enqueueSyncOperation({
        context: {
          ...baseContext,
          businessId: BUSINESS_B,
        },
        clientOperationId: "client-duplicate",
        operationType: "ORDER_CREATE",
        payload: validPayloads.ORDER_CREATE,
      }),
    ).rejects.toThrow();
  });
});

describe("getSyncOperation", () => {
  it("enforces business and branch scope", async () => {
    const operation = {
      id: "sync-1",
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      clientOperationId: "client-001",
      operationType: "ORDER_CREATE",
      payload: validPayloads.ORDER_CREATE,
      status: "PENDING",
    };

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(operation);

    await expect(
      getSyncOperation("sync-1", baseContext),
    ).resolves.toEqual(operation);

    expect(prismaMock.offlineSyncOperation.findFirst).toHaveBeenCalledWith({
      where: {
        id: "sync-1",
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: USER_A,
      },
    });
  });

  it("does not expose an operation from another business", async () => {
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(null);

    await expect(
      getSyncOperation("sync-1", {
        ...baseContext,
        businessId: BUSINESS_B,
      }),
    ).rejects.toThrow("Sync operation not found");
  });

  it("does not expose an operation from another branch", async () => {
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(null);

    await expect(
      getSyncOperation("sync-1", {
        ...baseContext,
        branchId: BRANCH_B,
        actorUserId: USER_A,
        actorRole: baseContext.actorRole,
      }),
    ).rejects.toThrow("Sync operation not found");
  });

  it("does not expose another user's operation in the same business and branch", async () => {
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(null);

    await expect(
      getSyncOperation("sync-1", {
        ...baseContext,
        actorUserId: "user-B",
      }),
    ).rejects.toMatchObject({
      message: "Sync operation not found",
      statusCode: 404,
    });

    expect(prismaMock.offlineSyncOperation.findFirst).toHaveBeenCalledWith({
      where: {
        id: "sync-1",
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: "user-B",
      },
    });
  });
});

describe("listSyncOperations", () => {
  it("lists only operations belonging to the authenticated business and branch", async () => {
    const operations = [
      {
        id: "sync-1",
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: USER_A,
        operationType: "CUSTOMER_CREATE",
        payload: { name: "Customer", phone: "08000000000" },
        status: "PENDING",
      },
    ];

    prismaMock.offlineSyncOperation.findMany.mockResolvedValue(operations);
    prismaMock.offlineSyncOperation.count.mockResolvedValue(1);

    const result = await listSyncOperations({
      context: baseContext,
      page: 1,
      pageSize: 25,
    });

    expect(result).toEqual({
      data: operations,
      pagination: {
        page: 1,
        pageSize: 25,
        total: 1,
        totalPages: 1,
      },
    });

    const expectedWhere = {
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      operationType: {
        in: [
          "ORDER_CREATE",
          "ORDER_UPDATE",
          "CUSTOMER_CREATE",
          "CUSTOMER_UPDATE",
        ],
      },
    };

    expect(prismaMock.offlineSyncOperation.findMany).toHaveBeenCalledWith({
      where: expectedWhere,
      orderBy: {
        createdAt: "desc",
      },
      skip: 0,
      take: 25,
    });

    expect(prismaMock.offlineSyncOperation.count).toHaveBeenCalledWith({ where: expectedWhere });
  });

  it("supports status filtering and pagination", async () => {
    prismaMock.offlineSyncOperation.findMany.mockResolvedValue([]);
    prismaMock.offlineSyncOperation.count.mockResolvedValue(0);

    const result = await listSyncOperations({
      context: baseContext,
      status: "FAILED",
      page: 2,
      pageSize: 10,
    });

    expect(result.pagination).toEqual({
      page: 2,
      pageSize: 10,
      total: 0,
      totalPages: 0,
    });

    expect(prismaMock.offlineSyncOperation.findMany).toHaveBeenCalledWith({
      where: {
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: USER_A,
        operationType: {
          in: [
            "ORDER_CREATE",
            "ORDER_UPDATE",
            "CUSTOMER_CREATE",
            "CUSTOMER_UPDATE",
          ],
        },
        status: "FAILED",
      },
      orderBy: {
        createdAt: "desc",
      },
      skip: 10,
      take: 10,
    });
  });

  it("limits an order-only viewer to order operations", async () => {
    vi.mocked(hasPermission)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    prismaMock.offlineSyncOperation.findMany.mockResolvedValue([]);
    prismaMock.offlineSyncOperation.count.mockResolvedValue(0);

    await listSyncOperations({
      context: baseContext,
      page: 1,
      pageSize: 25,
    });

    expect(prismaMock.offlineSyncOperation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          actorUserId: USER_A,
          operationType: { in: ["ORDER_CREATE", "ORDER_UPDATE"] },
        }),
      }),
    );
  });

  it("limits a customer-only viewer to customer operations", async () => {
    vi.mocked(hasPermission)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    prismaMock.offlineSyncOperation.findMany.mockResolvedValue([]);
    prismaMock.offlineSyncOperation.count.mockResolvedValue(0);

    await listSyncOperations({
      context: baseContext,
      page: 1,
      pageSize: 25,
    });

    expect(prismaMock.offlineSyncOperation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          actorUserId: USER_A,
          operationType: { in: ["CUSTOMER_CREATE", "CUSTOMER_UPDATE"] },
        }),
      }),
    );
  });

  it("denies listing when the user has neither order nor customer view permission", async () => {
    vi.mocked(hasPermission)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false);

    await expect(
      listSyncOperations({
        context: baseContext,
        page: 1,
        pageSize: 25,
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
    });

    expect(prismaMock.offlineSyncOperation.findMany).not.toHaveBeenCalled();
    expect(prismaMock.offlineSyncOperation.count).not.toHaveBeenCalled();
  });
});

describe("enqueueSyncOperation validation and safety", () => {
  it("rejects an invalid payload", async () => {
    await expect(
      enqueueSyncOperation({
        context: baseContext,
        clientOperationId: "client-invalid-payload",
        operationType: "ORDER_CREATE",
        payload: {},
      }),
    ).rejects.toMatchObject({
      message: "Invalid offline sync operation payload",
      statusCode: 422,
    });

    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it("rejects an invalid UUID inside an order payload", async () => {
    await expect(
      enqueueSyncOperation({
        context: baseContext,
        clientOperationId: "client-invalid-uuid",
        operationType: "ORDER_CREATE",
        payload: {
          customerId: "not-a-uuid",
          items: [
            {
              serviceId: "550e8400-e29b-41d4-a716-446655440001",
              quantity: 1,
            },
          ],
        },
      }),
    ).rejects.toMatchObject({
      message: "Invalid offline sync operation payload",
      statusCode: 422,
    });
  });

  it("rejects an unsupported operation type", async () => {
    await expect(
      enqueueSyncOperation({
        context: baseContext,
        clientOperationId: "client-unsupported",
        operationType: "PAYMENT_CREATE" as never,
        payload: {},
      }),
    ).rejects.toThrow();
    
    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it("rejects reuse of a client operation id with a different payload", async () => {
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue({
      id: "sync-existing",
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      clientOperationId: "client-reused",
      operationType: "ORDER_CREATE",
      payloadVersion: 1,
      payload: {
        customerId: "550e8400-e29b-41d4-a716-446655440000",
        items: [
          {
            serviceId: "550e8400-e29b-41d4-a716-446655440001",
            quantity: 1,
          },
        ],
      },
      status: "PENDING",
    });

    await expect(
      enqueueSyncOperation({
        context: baseContext,
        clientOperationId: "client-reused",
        operationType: "ORDER_CREATE",
        payload: {
          customerId: "550e8400-e29b-41d4-a716-446655440000",
          items: [
            {
              serviceId: "550e8400-e29b-41d4-a716-446655440001",
              quantity: 2,
            },
          ],
        },
      }),
    ).rejects.toMatchObject({
      message:
        "Client operation ID is already used for a different sync operation",
      statusCode: 409,
    });

    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it("rejects reuse of a client operation id with a different operation type", async () => {
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue({
      id: "sync-existing",
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      clientOperationId: "client-reused-type",
      operationType: "CUSTOMER_CREATE",
      payloadVersion: 1,
      payload: {
        name: "Test Customer",
        phone: "08012345678",
      },
      status: "PENDING",
    });

    await expect(
      enqueueSyncOperation({
        context: baseContext,
        clientOperationId: "client-reused-type",
        operationType: "ORDER_CREATE",
        payload: validPayloads.ORDER_CREATE,
      }),
    ).rejects.toMatchObject({
      message:
        "Client operation ID is already used for a different sync operation",
      statusCode: 409,
    });

    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it("rejects a branch that does not belong to the authenticated business", async () => {
    prismaMock.branch.findFirst.mockResolvedValue(null);

    await expect(
      enqueueSyncOperation({
        context: {
          ...baseContext,
          branchId: BRANCH_B,
        },
        clientOperationId: "client-wrong-branch",
        operationType: "ORDER_CREATE",
        payload: validPayloads.ORDER_CREATE,
      }),
    ).rejects.toMatchObject({
      message: "Branch is not part of the business context",
      statusCode: 403,
    });

    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it("rejects an actor that does not belong to the authenticated business", async () => {
    prismaMock.user.findFirst.mockResolvedValue(null);

    await expect(
      enqueueSyncOperation({
        context: {
          ...baseContext,
          actorUserId: "foreign-user",
        },
        clientOperationId: "client-wrong-actor",
        operationType: "ORDER_CREATE",
        payload: validPayloads.ORDER_CREATE,
      }),
    ).rejects.toMatchObject({
      message: "Actor is not part of the business context",
      statusCode: 403,
    });

    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it("treats equivalent JSON with different object key order as the same operation", async () => {
    const payload = {
      customerId: "550e8400-e29b-41d4-a716-446655440000",
      items: [
        {
          serviceId: "550e8400-e29b-41d4-a716-446655440001",
          quantity: 1,
        },
      ],
    };

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue({
      id: "sync-equivalent",
      businessId: BUSINESS_A,
      branchId: BRANCH_A,
      actorUserId: USER_A,
      clientOperationId: "client-equivalent",
      operationType: "ORDER_CREATE",
      payloadVersion: 1,
      payload,
      status: "PENDING",
    });

    await expect(
      enqueueSyncOperation({
        context: baseContext,
        clientOperationId: "client-equivalent",
        operationType: "ORDER_CREATE",
        payload: {
          items: [
            {
              serviceId: "550e8400-e29b-41d4-a716-446655440001",
              quantity: 1,
            },
          ],
          customerId: "550e8400-e29b-41d4-a716-446655440000",
        },
      }),
    ).resolves.toMatchObject({
      id: "sync-equivalent",
    });

    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });
});

describe("replaySyncOperation", () => {
  const customerCreateOperation = {
    id: "sync-replay-1",
    businessId: BUSINESS_A,
    branchId: BRANCH_A,
    actorUserId: USER_A,
    clientOperationId: "client-replay-001",
    operationType: "CUSTOMER_CREATE" as const,
    status: "PENDING" as const,
    payloadVersion: 1,
    payload: {
      name: "Replay Customer",
      phone: "08012345678",
    },
    attemptCount: 0,
    lastAttemptAt: null,
    processedAt: null,
    conflictReason: null,
    lastError: null,
    correlationId: "corr-replay-001",
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const CLAIMED_AT = new Date("2026-12-08T00:00:00.000Z");

  function claimedSyncOperation<T extends { attemptCount: number }>(operation: T) {
    return {
      ...operation,
      status: "PROCESSING" as const,
      attemptCount: operation.attemptCount + 1,
      lastAttemptAt: CLAIMED_AT,
      lastError: null,
      conflictReason: null,
    };
  }

  it("replays a customer create, marks it applied, and preserves the operation", async () => {
    const appliedOperation = {
      ...customerCreateOperation,
      status: "APPLIED" as const,
      attemptCount: 1,
      processedAt: expect.any(Date),
      lastAttemptAt: CLAIMED_AT,
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: "CUSTOMER_CREATE",
        payload: customerCreateOperation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(customerCreateOperation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({
      count: 1,
    });

    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(
      claimedSyncOperation(customerCreateOperation),
    );

    findPossibleDuplicatesMock.mockResolvedValue([]);
    createCustomerMock.mockResolvedValue({
      id: "customer-replay-1",
    } as Awaited<ReturnType<typeof createCustomer>>);

    const result = await replaySyncOperation({
      id: customerCreateOperation.id,
      context: baseContext,
    });

    expect(hasPermission).toHaveBeenCalledWith(
      USER_A,
      BUSINESS_A,
      "BUSINESS_OWNER",
      "customers.create",
    );

    expect(findPossibleDuplicates).toHaveBeenCalledWith(
      BUSINESS_A,
      BRANCH_A,
      USER_A,
      "08012345678",
      undefined,
      prismaMock,
    );

    expect(createCustomer).toHaveBeenCalledWith(
      {
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        name: "Replay Customer",
        phone: "08012345678",
      },
      prismaMock,
    );

    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: customerCreateOperation.id,
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: USER_A,
        status: "PROCESSING",
        attemptCount: 1,
        lastAttemptAt: CLAIMED_AT,
      }),
      data: expect.objectContaining({
        status: "APPLIED",
        resultId: "customer-replay-1",
        processedAt: expect.any(Date),
      }),
    }));

    expect(result).toMatchObject({
      status: "APPLIED",
      operation: appliedOperation,
      result: {
        id: "customer-replay-1",
      },
    });
  });

  it("does not replay an operation outside the authenticated business and branch", async () => {
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(null);

    await expect(
      replaySyncOperation({
        id: "sync-foreign",
        context: {
          ...baseContext,
          businessId: BUSINESS_B,
        },
      }),
    ).rejects.toMatchObject({
      message: "Sync operation not found",
      statusCode: 404,
    });

    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });


  it("does not replay another user's operation, including an already-applied operation", async () => {
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(null);

    await expect(
      replaySyncOperation({
        id: customerCreateOperation.id,
        context: {
          ...baseContext,
          actorUserId: "user-B",
        },
      }),
    ).rejects.toMatchObject({
      message: "Sync operation not found",
      statusCode: 404,
    });

    expect(prismaMock.offlineSyncOperation.findFirst).toHaveBeenCalledWith({
      where: {
        id: customerCreateOperation.id,
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: "user-B",
      },
      select: {
        actorUserId: true,
        operationType: true,
        payload: true,
        status: true,
      },
    });

    expect(hasPermission).not.toHaveBeenCalled();
    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("re-checks the current permission before replaying", async () => {
    const { hasPermission: permissionMock } =
      await import("../../src/modules/permissions/permissions.service.js");

    vi.mocked(permissionMock).mockResolvedValueOnce(false);

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue({
      actorUserId: USER_A,
      operationType: "CUSTOMER_CREATE",
      payload: customerCreateOperation.payload,
      status: "PENDING",
    });

    await expect(
      replaySyncOperation({
        id: customerCreateOperation.id,
        context: baseContext,
      }),
    ).rejects.toMatchObject({
      message:
        "Insufficient permissions to replay this offline sync operation",
      statusCode: 403,
    });

    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("checks view permission when another replay applies the operation before claim", async () => {
    const appliedOperation = {
      ...customerCreateOperation,
      status: "APPLIED" as const,
      attemptCount: 1,
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: "CUSTOMER_CREATE",
        payload: customerCreateOperation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(appliedOperation)
      .mockResolvedValueOnce(appliedOperation);

    vi.mocked(hasPermission)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    await expect(
      replaySyncOperation({
        id: customerCreateOperation.id,
        context: baseContext,
      }),
    ).rejects.toMatchObject({
      message: "Sync operation not found",
      statusCode: 404,
    });

    expect(hasPermission).toHaveBeenNthCalledWith(
      1,
      USER_A,
      BUSINESS_A,
      "BUSINESS_OWNER",
      "customers.create",
    );
    expect(hasPermission).toHaveBeenNthCalledWith(
      2,
      USER_A,
      BUSINESS_A,
      "BUSINESS_OWNER",
      "customers.view",
    );

    expect(prismaMock.offlineSyncOperation.findFirst).toHaveBeenNthCalledWith(
      3,
      {
        where: {
          id: customerCreateOperation.id,
          businessId: BUSINESS_A,
          branchId: BRANCH_A,
          actorUserId: USER_A,
        },
      },
    );

    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("returns the existing applied operation without replaying it again", async () => {
    const appliedOperation = {
      ...customerCreateOperation,
      status: "APPLIED" as const,
      attemptCount: 1,
    };

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue({
      actorUserId: USER_A,
      operationType: "CUSTOMER_CREATE",
      payload: customerCreateOperation.payload,
      status: "APPLIED",
    });

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValueOnce({
      actorUserId: USER_A,
      operationType: "CUSTOMER_CREATE",
      payload: customerCreateOperation.payload,
      status: "APPLIED",
    });

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValueOnce(
      appliedOperation,
    );

    const result = await replaySyncOperation({
      id: customerCreateOperation.id,
      context: baseContext,
    });

    expect(result).toEqual({
      status: "APPLIED",
      operation: appliedOperation,
      alreadyApplied: true,
    });

    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("denies an applied replay after current permission is revoked without changing the result", async () => {
    vi.mocked(hasPermission).mockResolvedValue(false);
    const existing = { ...customerCreateOperation, status: "APPLIED", resultId: "customer-existing" };
    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue({
      actorUserId: USER_A, operationType: "CUSTOMER_CREATE",
      payload: customerCreateOperation.payload, status: "APPLIED",
    });
    await expect(replaySyncOperation({ id: existing.id, context: baseContext }))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(prismaMock.offlineSyncOperation.update).not.toHaveBeenCalled();
    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("marks a duplicate customer create as a conflict and preserves the historical operation", async () => {
    const conflictOperation = {
      ...customerCreateOperation,
      status: "CONFLICT" as const,
      attemptCount: 1,
      conflictReason: "A customer with this phone number already exists",
      lastError: null,
      lastAttemptAt: CLAIMED_AT,
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: "CUSTOMER_CREATE",
        payload: customerCreateOperation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(customerCreateOperation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({
      count: 1,
    });

    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(
      claimedSyncOperation(customerCreateOperation),
    );

    findPossibleDuplicatesMock.mockResolvedValue([
      {
        id: "existing-customer",
        name: "Existing Customer",
        phone: "08012345678",
      },
    ]);

    const result = await replaySyncOperation({
      id: customerCreateOperation.id,
      context: baseContext,
    });

    expect(result).toEqual({
      status: "CONFLICT",
      operation: conflictOperation,
    });

    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: customerCreateOperation.id,
        status: "PROCESSING",
        attemptCount: 1,
        lastAttemptAt: CLAIMED_AT,
      }),
      data: expect.objectContaining({
        status: "CONFLICT",
        conflictReason: "A customer with this phone number already exists",
      }),
    }));

    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("replays a customer update through the customer service", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-customer-update",
      clientOperationId: "client-customer-update",
      operationType: "CUSTOMER_UPDATE" as const,
      payload: {
        customerId: "550e8400-e29b-41d4-a716-446655440004",
        data: {
          name: "Updated Replay Customer",
        },
      },
    };

    const applied = {
      ...operation,
      status: "APPLIED" as const,
      attemptCount: 1,
      lastAttemptAt: CLAIMED_AT,
      processedAt: expect.any(Date),
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(claimedSyncOperation(operation));
    updateCustomerMock.mockResolvedValue({} as Awaited<ReturnType<typeof updateCustomer>>);

    const result = await replaySyncOperation({
      id: operation.id,
      context: baseContext,
    });

    expect(hasPermission).toHaveBeenCalledWith(
      USER_A,
      BUSINESS_A,
      "BUSINESS_OWNER",
      "customers.update",
    );

    expect(updateCustomer).toHaveBeenCalledWith(
      "550e8400-e29b-41d4-a716-446655440004",
      BUSINESS_A,
      BRANCH_A,
      USER_A,
      { name: "Updated Replay Customer" },
      prismaMock,
    );

    expect(result).toMatchObject({
      status: "APPLIED",
      operation: applied,
    });
  });

  it("replays an order create through the order service", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-order-create",
      clientOperationId: "client-order-create",
      operationType: "ORDER_CREATE" as const,
      payload: {
        customerId: "550e8400-e29b-41d4-a716-446655440000",
        items: [
          {
            serviceId: "550e8400-e29b-41d4-a716-446655440001",
            quantity: 2,
            colors: ["White", "Blue"],
          },
        ],
        adjustments: [
          {
            adjustmentId: "550e8400-e29b-41d4-a716-446655440005",
            scope: "ITEMS",
            itemIndexes: [0],
          },
        ],
        taxRuleIds: ["550e8400-e29b-41d4-a716-446655440006"],
        expectedReadyAt: "2026-09-10T12:00:00.000Z",
        garmentNote: "Handle carefully",
        internalNote: "Offline order",
      },
    };

    const applied = {
      ...operation,
      status: "APPLIED" as const,
      attemptCount: 1,
      lastAttemptAt: CLAIMED_AT,
      processedAt: expect.any(Date),
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(claimedSyncOperation(operation));
    createOrderMock.mockResolvedValue({ id: "order-replay-1" } as Awaited<ReturnType<typeof createOrder>>);

    const result = await replaySyncOperation({
      id: operation.id,
      context: baseContext,
    });

    expect(hasPermission).toHaveBeenCalledWith(
      USER_A,
      BUSINESS_A,
      "BUSINESS_OWNER",
      "orders.create",
    );

    expect(createOrder).toHaveBeenCalledWith(
      {
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: USER_A,
        idempotencyKey: "client-order-create",
        customerId: "550e8400-e29b-41d4-a716-446655440000",
        items: [
          {
            serviceId: "550e8400-e29b-41d4-a716-446655440001",
            quantity: 2,
            colors: ["White", "Blue"],
          },
        ],
        adjustments: [
          {
            adjustmentId: "550e8400-e29b-41d4-a716-446655440005",
            scope: "ITEMS",
            itemIndexes: [0],
          },
        ],
        taxRuleIds: ["550e8400-e29b-41d4-a716-446655440006"],
        expectedReadyAt: new Date("2026-09-10T12:00:00.000Z"),
        garmentNote: "Handle carefully",
        internalNote: "Offline order",
      },
      prismaMock,
    );
    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: operation.id,
        status: "PROCESSING",
        attemptCount: 1,
        lastAttemptAt: CLAIMED_AT,
      }),
      data: expect.objectContaining({
        status: "APPLIED",
        resultId: "order-replay-1",
      }),
    }));

    expect(result).toMatchObject({
      status: "APPLIED",
      operation: applied,
    });
  });

  it("marks a failed order creation as FAILED and never APPLIED", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-order-create-failed",
      clientOperationId: "client-order-create-failed",
      operationType: "ORDER_CREATE" as const,
      payload: validPayloads.ORDER_CREATE,
    };
    const failureMessage = "Order creation failed";

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(
      claimedSyncOperation(operation),
    );
    createOrderMock.mockRejectedValue(new Error(failureMessage));

    await expect(replaySyncOperation({
      id: operation.id,
      context: baseContext,
      throwOnFailure: true,
    })).rejects.toThrow(failureMessage);

    const updates = prismaMock.offlineSyncOperation.updateMany.mock.calls;
    expect(updates).toHaveLength(2);

    expect(updates[0]![0]).toEqual(expect.objectContaining({
      data: expect.objectContaining({ status: "PROCESSING" }),
    }));

    expect(updates[1]![0]).toEqual(expect.objectContaining({
      where: expect.objectContaining({
        id: operation.id,
        status: "PROCESSING",
        attemptCount: 1,
        lastAttemptAt: CLAIMED_AT,
      }),
      data: expect.objectContaining({
        status: "FAILED",
        lastError: failureMessage,
      }),
    }));

    expect(updates.some(([args]) => args.data?.status === "APPLIED")).toBe(false);
    expect(createOrderMock).toHaveBeenCalledOnce();
  });

  it("does not create a second order when an idempotent operation is already applied", async () => {
    const appliedOperation = {
      ...customerCreateOperation,
      id: "sync-order-already-applied",
      clientOperationId: "client-order-already-applied",
      operationType: "ORDER_CREATE" as const,
      status: "APPLIED" as const,
      payload: validPayloads.ORDER_CREATE,
      resultId: "order-existing-1",
    };
    const existingOrder = { id: "order-existing-1", orderNumber: "00042", orderTotal: 1200 };
    getOrderForBusinessMock.mockResolvedValue(existingOrder as never);
    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: appliedOperation.operationType,
        payload: appliedOperation.payload,
        status: "APPLIED",
      })
      .mockResolvedValueOnce(appliedOperation);

    const result = await replaySyncOperation({
      id: appliedOperation.id,
      context: baseContext,
    });

    expect(result).toMatchObject({
      status: "APPLIED",
      operation: appliedOperation,
      result: existingOrder,
      alreadyApplied: true,
    });
    expect(createOrderMock).not.toHaveBeenCalled();
    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
  });

  it("does not guess or recreate a legacy applied order when resultId is null", async () => {
    const legacyAppliedOperation = {
      ...customerCreateOperation,
      id: "sync-order-legacy-applied",
      clientOperationId: "client-order-legacy-applied",
      operationType: "ORDER_CREATE" as const,
      status: "APPLIED" as const,
      payload: validPayloads.ORDER_CREATE,
      resultId: null,
    };
    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: legacyAppliedOperation.operationType,
        payload: legacyAppliedOperation.payload,
        status: "APPLIED",
      })
      .mockResolvedValueOnce(legacyAppliedOperation);

    const result = await replaySyncOperation({
      id: legacyAppliedOperation.id,
      context: baseContext,
    });

    expect(result).toMatchObject({
      status: "APPLIED",
      operation: legacyAppliedOperation,
      alreadyApplied: true,
    });
    expect(result).not.toHaveProperty("result");
    expect(getOrderForBusinessMock).not.toHaveBeenCalled();
    expect(createOrderMock).not.toHaveBeenCalled();
    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
  });

  it("replays an order customer transfer through the order service", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-order-transfer",
      clientOperationId: "client-order-transfer",
      operationType: "ORDER_UPDATE" as const,
      payload: {
        action: "TRANSFER_CUSTOMER" as const,
        orderId: "550e8400-e29b-41d4-a716-446655440002",
        customerId: "550e8400-e29b-41d4-a716-446655440003",
      },
    };

    const applied = {
      ...operation,
      status: "APPLIED" as const,
      attemptCount: 1,
      lastAttemptAt: CLAIMED_AT,
      processedAt: expect.any(Date),
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(claimedSyncOperation(operation));
    transferOrderMock.mockResolvedValue({} as Awaited<ReturnType<typeof transferOrder>>);

    const result = await replaySyncOperation({
      id: operation.id,
      context: baseContext,
    });

    expect(hasPermission).toHaveBeenCalledWith(
      USER_A,
      BUSINESS_A,
      "BUSINESS_OWNER",
      "orders.update",
    );

    expect(transferOrder).toHaveBeenCalledWith(
      operation.payload.orderId,
      BUSINESS_A,
      BRANCH_A,
      operation.payload.customerId,
      USER_A,
      prismaMock,
    );

    expect(result).toMatchObject({
      status: "APPLIED",
      operation: applied,
    });
  });

  it("replays a reasoned pickup override through the order service", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-order-status",
      clientOperationId: "client-order-status",
      operationType: "ORDER_UPDATE" as const,
      payload: {
        action: "UPDATE_STATUS" as const,
        orderId: "550e8400-e29b-41d4-a716-446655440002",
        status: "PICKED_UP" as const,
        pickupOverrideReason: "Approved by branch manager",
      },
    };

    const applied = {
      ...operation,
      status: "APPLIED" as const,
      attemptCount: 1,
      lastAttemptAt: CLAIMED_AT,
      processedAt: expect.any(Date),
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(claimedSyncOperation(operation));
    updateOrderStatusMock.mockResolvedValue({} as Awaited<ReturnType<typeof updateOrderStatus>>);

    const result = await replaySyncOperation({
      id: operation.id,
      context: baseContext,
    });

    expect(hasPermission).toHaveBeenNthCalledWith(
      1, USER_A, BUSINESS_A, "BUSINESS_OWNER", "orders.change_status",
    );
    expect(hasPermission).toHaveBeenNthCalledWith(
      2, USER_A, BUSINESS_A, "BUSINESS_OWNER", "orders.pickup_override",
    );

    expect(updateOrderStatus).toHaveBeenCalledWith(
      operation.payload.orderId,
      BUSINESS_A,
      BRANCH_A,
      "PICKED_UP",
      prismaMock,
      {
        actorUserId: USER_A,
        actorRole: "BUSINESS_OWNER",
        notificationChoice: "NONE",
        pickupOverrideReason: "Approved by branch manager",
      },
    );

    expect(result).toMatchObject({
      status: "APPLIED",
      operation: applied,
    });
  });

  it("fails offline pickup replay when no override reason was supplied for an unpaid order", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-unpaid-pickup",
      clientOperationId: "client-unpaid-pickup",
      operationType: "ORDER_UPDATE" as const,
      payload: {
        action: "UPDATE_STATUS" as const,
        orderId: "550e8400-e29b-41d4-a716-446655440002",
        status: "PICKED_UP" as const,
      },
    };
    const failed = {
      ...operation,
      status: "FAILED" as const,
      attemptCount: 1,
      lastAttemptAt: CLAIMED_AT,
      lastError: "This customer has not completed payment, so these items cannot be picked up.",
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);
    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(claimedSyncOperation(operation));
    updateOrderStatusMock.mockRejectedValue(
      new AppError("This customer has not completed payment, so these items cannot be picked up.", 422),
    );

    const result = await replaySyncOperation({ id: operation.id, context: baseContext });

    expect(updateOrderStatusMock).toHaveBeenCalledWith(
      operation.payload.orderId,
      BUSINESS_A,
      BRANCH_A,
      "PICKED_UP",
      prismaMock,
      { actorUserId: USER_A, actorRole: "BUSINESS_OWNER", notificationChoice: "NONE" },
    );
    expect(result).toMatchObject({ status: "FAILED", operation: failed });
  });

  it("rejects a missing domain record without marking it as a conflict", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-missing-customer",
      clientOperationId: "client-missing-customer",
      operationType: "CUSTOMER_UPDATE" as const,
      payload: {
        customerId: "550e8400-e29b-41d4-a716-446655440004",
        data: {
          name: "Missing Customer",
        },
      },
    };

    const rejected = {
      ...operation,
      status: "REJECTED" as const,
      attemptCount: 1,
      lastAttemptAt: CLAIMED_AT,
      lastError: "Customer not found",
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(claimedSyncOperation(operation));

    updateCustomerMock.mockRejectedValue(
      new AppError("Customer not found", 404),
    );

    const result = await replaySyncOperation({
      id: operation.id,
      context: baseContext,
    });

    expect(result).toMatchObject({
      status: "REJECTED",
      operation: rejected,
    });
  });

  it("returns an already conflicted operation without replaying it", async () => {
    const conflicted = { ...customerCreateOperation, status: "CONFLICT" as const };
    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
      actorUserId: USER_A,
      operationType: "CUSTOMER_CREATE",
      payload: customerCreateOperation.payload,
      status: "CONFLICT",
      })
      .mockResolvedValueOnce(conflicted);

    await expect(replaySyncOperation({
        id: customerCreateOperation.id,
        context: baseContext,
      })).resolves.toMatchObject({ status: "CONFLICT", operation: conflicted });

    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("blocks a non-stale processing operation from being replayed concurrently", async () => {
    const processingOperation = {
      ...customerCreateOperation,
      status: "PROCESSING" as const,
      attemptCount: 1,
      lastAttemptAt: new Date(),
    };

    prismaMock.offlineSyncOperation.findFirst.mockResolvedValue(
      processingOperation,
    );

    await expect(
      replaySyncOperation({
        id: processingOperation.id,
        context: baseContext,
      }),
    ).rejects.toMatchObject({
      message: "Sync operation is already being processed",
      statusCode: 409,
    });

    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("does not let a replay worker that lost ownership write a terminal status", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-replay-lost-ownership",
      clientOperationId: "client-replay-lost-ownership",
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });

    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(
      claimedSyncOperation(operation),
    );
    findPossibleDuplicatesMock.mockResolvedValue([]);
    createCustomerMock.mockResolvedValue({
      id: "customer-replay-lost-ownership",
    } as Awaited<ReturnType<typeof createCustomer>>);

    await expect(replaySyncOperation({
      id: operation.id,
      context: baseContext,
    })).rejects.toMatchObject({
      message: "Sync operation is already being processed",
      statusCode: 409,
    });

    expect(createCustomer).toHaveBeenCalledTimes(1);
    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenCalledTimes(3);
    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          id: operation.id,
          status: "PROCESSING",
          attemptCount: 1,
          lastAttemptAt: CLAIMED_AT,
        }),
        data: expect.objectContaining({ status: "APPLIED" }),
      }),
    );
    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        where: expect.objectContaining({
          id: operation.id,
          status: "PROCESSING",
          attemptCount: 1,
          lastAttemptAt: CLAIMED_AT,
        }),
        data: expect.objectContaining({ status: "FAILED" }),
      }),
    );
  });

  it("reclaims a stale processing operation and replays it", async () => {
    const staleDate = new Date(Date.now() - 10 * 60 * 1000);

    const processingOperation = {
      ...customerCreateOperation,
      status: "PROCESSING" as const,
      attemptCount: 1,
      lastAttemptAt: staleDate,
    };

    const reclaimedOperation = {
      ...processingOperation,
      status: "PROCESSING" as const,
      attemptCount: 2,
      lastAttemptAt: new Date(),
    };

    const appliedOperation = {
      ...reclaimedOperation,
      status: "APPLIED" as const,
      processedAt: expect.any(Date),
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: "CUSTOMER_CREATE",
        payload: customerCreateOperation.payload,
        status: "PROCESSING",
      })
      .mockResolvedValueOnce(processingOperation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({
      count: 1,
    });

    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(
      reclaimedOperation,
    );

    findPossibleDuplicatesMock.mockResolvedValue([]);
    createCustomerMock.mockResolvedValue({} as Awaited<ReturnType<typeof createCustomer>>);

    const result = await replaySyncOperation({
      id: processingOperation.id,
      context: baseContext,
    });

    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenCalledWith({
      where: {
        id: processingOperation.id,
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: USER_A,
        status: "PROCESSING",
        lastAttemptAt: staleDate,
      },
      data: {
        status: "PROCESSING",
        attemptCount: {
          increment: 1,
        },
        lastAttemptAt: expect.any(Date),
        lastError: null,
        conflictReason: null,
      },
    });

    expect(createCustomer).toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "APPLIED",
      operation: expect.objectContaining({
        ...appliedOperation,
        processedAt: expect.any(Date),
        lastAttemptAt: expect.any(Date),
      }),
    });
  });

  it.each([
    "REJECTED",
    "CONFLICT",
  ] as const)("does not replay an operation already in terminal state %s", async (status) => {
    const operation = {
      ...customerCreateOperation,
      status,
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
      actorUserId: USER_A,
      operationType: operation.operationType,
      payload: operation.payload,
      status,
      })
      .mockResolvedValueOnce(operation);

    await expect(replaySyncOperation({
        id: operation.id,
        context: baseContext,
      })).resolves.toMatchObject({ status, operation });

    expect(prismaMock.offlineSyncOperation.updateMany).not.toHaveBeenCalled();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it("retries a FAILED operation and can apply it successfully", async () => {
    const failedOperation = {
      ...customerCreateOperation,
      id: "sync-retry",
      clientOperationId: "client-retry",
      status: "FAILED" as const,
      attemptCount: 1,
      lastAttemptAt: new Date(Date.now() - 10 * 60 * 1000),
      lastError: "Temporary database failure",
    };

    const claimedOperation = {
      ...failedOperation,
      status: "PROCESSING" as const,
      attemptCount: 2,
      lastAttemptAt: new Date(),
      lastError: null,
      conflictReason: null,
    };

    const appliedOperation = {
      ...claimedOperation,
      status: "APPLIED" as const,
      processedAt: new Date(),
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: failedOperation.operationType,
        payload: failedOperation.payload,
        status: "FAILED",
      })
      .mockResolvedValueOnce(failedOperation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({
      count: 1,
    });

    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(
      claimedOperation,
    );

    findPossibleDuplicatesMock.mockResolvedValue([]);

    createCustomerMock.mockResolvedValue({} as Awaited<ReturnType<typeof createCustomer>>);

    const result = await replaySyncOperation({
      id: failedOperation.id,
      context: baseContext,
    });

    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenCalledWith({
      where: {
        id: failedOperation.id,
        businessId: BUSINESS_A,
        branchId: BRANCH_A,
        actorUserId: USER_A,
        status: "FAILED",
      },
      data: {
        status: "PROCESSING",
        attemptCount: {
          increment: 1,
        },
        lastAttemptAt: expect.any(Date),
        lastError: null,
        conflictReason: null,
      },
    });

    expect(createCustomer).toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "APPLIED",
      operation: expect.objectContaining({
        ...appliedOperation,
        processedAt: expect.any(Date),
        lastAttemptAt: expect.any(Date),
      }),
    });
  });

  it("marks an unrelated 409 AppError as FAILED rather than CONFLICT", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-replay-unrelated-409",
      clientOperationId: "client-replay-unrelated-409",
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: "CUSTOMER_CREATE",
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({
      count: 1,
    });

    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(
      claimedSyncOperation(operation),
    );

    findPossibleDuplicatesMock.mockResolvedValue([]);
    createCustomerMock.mockRejectedValue(
      new AppError("Another business conflict", 409),
    );

    const failedOperation = {
      ...operation,
      status: "FAILED" as const,
      attemptCount: 1,
      lastAttemptAt: CLAIMED_AT,
      lastError: "Another business conflict",
    };

    const result = await replaySyncOperation({
      id: operation.id,
      context: baseContext,
    });

    expect(result).toMatchObject({
      status: "FAILED",
      operation: failedOperation,
    });

    expect(result).not.toMatchObject({
      status: "CONFLICT",
    });

    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: operation.id,
        status: "PROCESSING",
        attemptCount: 1,
        lastAttemptAt: CLAIMED_AT,
      }),
      data: expect.objectContaining({
        status: "FAILED",
        lastError: "Another business conflict",
      }),
    }));
  });

  it("records an unexpected replay failure as FAILED", async () => {
    const operation = {
      ...customerCreateOperation,
      id: "sync-failed",
      clientOperationId: "client-failed",
    };

    const failedOperation = {
      ...operation,
      status: "FAILED" as const,
      attemptCount: 1,
      lastAttemptAt: CLAIMED_AT,
      lastError: "Database temporarily unavailable",
    };

    prismaMock.offlineSyncOperation.findFirst
      .mockResolvedValueOnce({
        actorUserId: USER_A,
        operationType: operation.operationType,
        payload: operation.payload,
        status: "PENDING",
      })
      .mockResolvedValueOnce(operation);

    prismaMock.offlineSyncOperation.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.offlineSyncOperation.findUniqueOrThrow.mockResolvedValue(claimedSyncOperation(operation));

    findPossibleDuplicatesMock.mockResolvedValue([]);

    createCustomerMock.mockRejectedValue(
      new Error("Database temporarily unavailable"),
    );

    const result = await replaySyncOperation({
      id: operation.id,
      context: baseContext,
    });

    expect(result).toMatchObject({
      status: "FAILED",
      operation: failedOperation,
    });

    expect(prismaMock.offlineSyncOperation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: operation.id,
        status: "PROCESSING",
        attemptCount: 1,
        lastAttemptAt: CLAIMED_AT,
      }),
      data: expect.objectContaining({
        status: "FAILED",
        lastError: "Database temporarily unavailable",
      }),
    }));
  });

});

describe("offline sync permission enforcement", () => {
  it.each([
    ["ORDER_CREATE", "orders.create"],
    ["CUSTOMER_CREATE", "customers.create"],
  ] as const)(
    "requires %s permission for %s",
    async (operationType, permission) => {
      const { hasPermission } = await import(
        "../../src/modules/permissions/permissions.service.js"
      );

      vi.mocked(hasPermission).mockResolvedValueOnce(false);

      await expect(
        enqueueSyncOperation({
          context: baseContext,
          clientOperationId: `client-denied-${operationType}`,
          operationType,
          payload: validPayloads[operationType],
        }),
      ).rejects.toMatchObject({
        message: "Insufficient permissions for this offline sync operation",
        statusCode: 403,
      });

      expect(hasPermission).toHaveBeenCalledWith(
        USER_A,
        BUSINESS_A,
        "BUSINESS_OWNER",
        permission,
      );
      expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
    },
  );

  it("requires the separate pickup override permission when an offline pickup includes an override reason", async () => {
    vi.mocked(hasPermission)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    await expect(enqueueSyncOperation({
      context: baseContext,
      clientOperationId: "client-pickup-override-denied",
      operationType: "ORDER_UPDATE",
      payload: {
        action: "UPDATE_STATUS",
        orderId: "550e8400-e29b-41d4-a716-446655440000",
        status: "PICKED_UP",
        pickupOverrideReason: "Customer requested release",
      },
    })).rejects.toMatchObject({
      message: "Insufficient permissions to authorize an unpaid pickup.",
      statusCode: 403,
    });

    expect(hasPermission).toHaveBeenNthCalledWith(
      2, USER_A, BUSINESS_A, "BUSINESS_OWNER", "orders.pickup_override",
    );
    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });

  it.each([
    ["TRANSFER_CUSTOMER", "orders.update"],
    ["UPDATE_STATUS", "orders.change_status"],
  ] as const)(
    "requires %s permission for ORDER_UPDATE",
    async (action, permission) => {
      const { hasPermission } = await import(
        "../../src/modules/permissions/permissions.service.js"
      );

      vi.mocked(hasPermission).mockResolvedValueOnce(false);

      const payload =
        action === "TRANSFER_CUSTOMER"
          ? {
              action,
              orderId: "550e8400-e29b-41d4-a716-446655440000",
              customerId: "550e8400-e29b-41d4-a716-446655440002",
            }
          : {
              action,
              orderId: "550e8400-e29b-41d4-a716-446655440000",
              status: "COMPLETED" as const,
            };

      await expect(
        enqueueSyncOperation({
          context: baseContext,
          clientOperationId: `client-denied-${action}`,
          operationType: "ORDER_UPDATE",
          payload,
        }),
      ).rejects.toMatchObject({
        message: "Insufficient permissions for this offline sync operation",
        statusCode: 403,
      });

      expect(hasPermission).toHaveBeenCalledWith(
        USER_A,
        BUSINESS_A,
        "BUSINESS_OWNER",
        permission,
      );
      expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
    },
  );

  it("requires customers.update for CUSTOMER_UPDATE", async () => {
    const { hasPermission } = await import(
      "../../src/modules/permissions/permissions.service.js"
    );

    vi.mocked(hasPermission).mockResolvedValueOnce(false);

    await expect(
      enqueueSyncOperation({
        context: baseContext,
        clientOperationId: "client-denied-CUSTOMER_UPDATE",
        operationType: "CUSTOMER_UPDATE",
        payload: validPayloads.CUSTOMER_UPDATE,
      }),
    ).rejects.toMatchObject({
      message: "Insufficient permissions for this offline sync operation",
      statusCode: 403,
    });

    expect(hasPermission).toHaveBeenCalledWith(
      USER_A,
      BUSINESS_A,
      "BUSINESS_OWNER",
      "customers.update",
    );
    expect(prismaMock.offlineSyncOperation.create).not.toHaveBeenCalled();
  });
});
