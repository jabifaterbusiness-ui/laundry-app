import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { OfflineSyncOperationType, OfflineSyncStatus } from "@prisma/client";
import { Prisma } from "@prisma/client";
import jwt from "jsonwebtoken";
import request from "supertest";
import { prisma } from "../../src/lib/prisma.js";
import { createOrder } from "../../src/modules/orders/orders.service.js";
import { createApp } from "../../src/app.js";

const isolatedDescribe = process.env.LA_SYNC_ISOLATED_PG === "1" ? describe : describe.skip;
const app = createApp();
const testedPermissions = [
  "orders.create",
  "orders.update",
  "orders.change_status",
  "orders.view",
  "customers.create",
  "customers.update",
] as const;
type TestedPermission = (typeof testedPermissions)[number];
type SyncOperationInput = {
  businessId: string;
  branchId: string;
  actorUserId: string;
  operationType: OfflineSyncOperationType;
  payload: Prisma.InputJsonValue;
  status?: OfflineSyncStatus;
  attemptCount?: number;
  lastAttemptAt?: Date | null;
  processedAt?: Date | null;
  resultId?: string | null;
  lastError?: string | null;
  conflictReason?: string | null;
};

const normalizePath = (value: string) => value.replaceAll("\\", "/").replace(/\/+$/u, "").toLocaleLowerCase();
const disposableClusterPath = /\/temp\/la-sync-(?:db|final)-review-[a-f0-9]{32}\/data$/u;

isolatedDescribe("sync routes against isolated PostgreSQL", () => {
  const tag = `pgverify-${randomUUID()}`;
  const slugTag = tag.toLocaleLowerCase().replaceAll(/[^a-z0-9-]/gu, "-");
  let businessA: { id: string };
  let businessB: { id: string };
  let branchA: { id: string };
  let branchA2: { id: string };
  let branchB: { id: string };
  let actorA: { id: string; email: string; businessId: string };
  let actorA2: { id: string; email: string; businessId: string };
  let actorB: { id: string; email: string; businessId: string };
  let seedCustomer: { id: string };
  let otherCustomer: { id: string };
  let serviceA: { id: string };
  let seedOrder: { id: string };
  let operationCounter = 0;

  function tokenFor(user: { id: string; email: string; businessId: string }) {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) throw new Error("The isolated API test access secret is missing.");
    return jwt.sign(
      { sub: user.id, email: user.email, securityRole: "STAFF", businessId: user.businessId },
      secret,
      { expiresIn: "15m" },
    );
  }

  function auth(user: { id: string; email: string; businessId: string }, branchId: string) {
    return { Authorization: `Bearer ${tokenFor(user)}`, "X-Branch-Id": branchId };
  }

  async function setPermissions(
    user: { id: string; businessId: string },
    allowed: readonly TestedPermission[],
  ) {
    for (const code of testedPermissions) {
      const [module, action] = code.split(".");
      const permission = await prisma.permission.upsert({
        where: { code },
        create: { code, module: module!, action: action!, description: `Isolated ${code} test permission` },
        update: {},
      });
      await prisma.userPermissionOverride.upsert({
        where: {
          businessId_userId_permissionId: {
            businessId: user.businessId,
            userId: user.id,
            permissionId: permission.id,
          },
        },
        create: {
          businessId: user.businessId,
          userId: user.id,
          permissionId: permission.id,
          allowed: allowed.includes(code),
        },
        update: { allowed: allowed.includes(code) },
      });
    }
  }

  async function createCustomer(name: string, suffix: string) {
    return prisma.customer.create({
      data: {
        businessId: businessA.id,
        name: `${tag} ${name}`,
        phone: `080${suffix.padStart(8, "0")}`,
      },
    });
  }

  function orderPayload(customerId: string): Prisma.InputJsonValue {
    return {
      customerId,
      items: [{ serviceId: serviceA.id, quantity: 1, colors: [] }],
    } as Prisma.InputJsonValue;
  }

  async function createOperation(input: SyncOperationInput) {
    operationCounter += 1;
    return prisma.offlineSyncOperation.create({
      data: {
        businessId: input.businessId,
        branchId: input.branchId,
        actorUserId: input.actorUserId,
        clientOperationId: `${tag}-${operationCounter}`,
        operationType: input.operationType,
        payloadVersion: 1,
        payload: input.payload,
        status: input.status ?? "PENDING",
        attemptCount: input.attemptCount ?? 0,
        ...(input.lastAttemptAt !== undefined && { lastAttemptAt: input.lastAttemptAt }),
        ...(input.processedAt !== undefined && { processedAt: input.processedAt }),
        ...(input.resultId !== undefined && { resultId: input.resultId }),
        ...(input.lastError !== undefined && { lastError: input.lastError }),
        ...(input.conflictReason !== undefined && { conflictReason: input.conflictReason }),
      },
    });
  }

  function replay(user: { id: string; email: string; businessId: string }, branchId: string, id: string) {
    return request(app)
      .post(`/api/v1/sync/${id}/replay`)
      .set(auth(user, branchId));
  }

  function getOperation(user: { id: string; email: string; businessId: string }, branchId: string, id: string) {
    return request(app)
      .get(`/api/v1/sync/${id}`)
      .set(auth(user, branchId));
  }

  async function assertSingleOrderAndInvoice(operationId: string, customerId: string) {
    const operation = await prisma.offlineSyncOperation.findUniqueOrThrow({ where: { id: operationId } });
    expect(operation.status).toBe("APPLIED");
    expect(operation.resultId).toBeTruthy();
    const orders = await prisma.order.findMany({
      where: { businessId: businessA.id, branchId: branchA.id, customerId },
    });
    expect(orders).toHaveLength(1);
    expect(orders[0]!.id).toBe(operation.resultId);
    const invoices = await prisma.invoice.findMany({
      where: { businessId: businessA.id, branchId: branchA.id, orderId: operation.resultId! },
      include: { order: { select: { id: true, businessId: true, branchId: true } } },
    });
    expect(invoices).toHaveLength(1);
    expect(invoices[0]!.order).toEqual({
      id: operation.resultId,
      businessId: businessA.id,
      branchId: branchA.id,
    });
    return { operation, order: orders[0]!, invoice: invoices[0]! };
  }

  beforeAll(async () => {
    const expectedDatabase = process.env.LA_SYNC_EXPECTED_DATABASE;
    const expectedPort = Number(process.env.LA_SYNC_EXPECTED_PORT);
    const expectedDataDirectory = process.env.LA_SYNC_EXPECTED_DATA_DIR;
    const databaseUrl = process.env.DATABASE_URL;
    if (!expectedDatabase || !Number.isInteger(expectedPort) || !expectedDataDirectory || !databaseUrl) {
      throw new Error("Isolated PostgreSQL identity variables are required before this suite can connect.");
    }
    const parsedUrl = new URL(databaseUrl);
    if (
      parsedUrl.hostname !== "127.0.0.1" ||
      Number(parsedUrl.port) !== expectedPort ||
      parsedUrl.pathname.slice(1) !== expectedDatabase ||
      !disposableClusterPath.test(normalizePath(expectedDataDirectory)) ||
      normalizePath(expectedDataDirectory).includes("laundryangel-batch2-acceptance")
    ) {
      throw new Error("The test connection does not match the verified disposable PostgreSQL target.");
    }

    await prisma.$connect();
    const identity = await prisma.$queryRaw<Array<{
      database: string;
      host: string;
      port: number;
      role: string;
      dataDirectory: string;
    }>>`
      SELECT current_database() AS database,
             inet_server_addr()::text AS host,
             inet_server_port() AS port,
             current_user AS role,
             current_setting('data_directory') AS "dataDirectory"
    `;
    const actual = identity[0];
    if (
      !actual || actual.database !== expectedDatabase ||
      !actual.host.startsWith("127.0.0.1/") || actual.port !== expectedPort ||
      actual.role !== "la_verify_admin" ||
      normalizePath(actual.dataDirectory) !== normalizePath(expectedDataDirectory)
    ) {
      await prisma.$disconnect();
      throw new Error("PostgreSQL identity verification failed; no test fixtures were written.");
    }

    businessA = await prisma.business.create({
      data: { name: `${tag} Business A`, slug: `${slugTag}-a` },
      select: { id: true },
    });
    businessB = await prisma.business.create({
      data: { name: `${tag} Business B`, slug: `${slugTag}-b` },
      select: { id: true },
    });
    const subscriptionDates = {
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };
    await prisma.subscription.createMany({
      data: [businessA.id, businessB.id].map((businessId) => ({
        businessId,
        plan: "MONTHLY" as const,
        status: "ACTIVE" as const,
        ...subscriptionDates,
      })),
    });
    branchA = await prisma.branch.create({ data: { businessId: businessA.id, name: `${tag} Branch A1` }, select: { id: true } });
    branchA2 = await prisma.branch.create({ data: { businessId: businessA.id, name: `${tag} Branch A2` }, select: { id: true } });
    branchB = await prisma.branch.create({ data: { businessId: businessB.id, name: `${tag} Branch B1` }, select: { id: true } });

    async function createStaff(emailSuffix: string, businessId: string) {
      const user = await prisma.user.create({
        data: {
          email: `${slugTag}-${emailSuffix}@example.invalid`,
          passwordHash: "isolated-test-only-not-a-password-hash",
          fullName: `${tag} ${emailSuffix}`,
          businessId,
          role: "Staff",
          securityRole: "STAFF",
        },
        select: { id: true, email: true },
      });
      return { ...user, businessId };
    }
    actorA = await createStaff("actor-a", businessA.id);
    actorA2 = await createStaff("actor-a2", businessA.id);
    actorB = await createStaff("actor-b", businessB.id);
    await prisma.userBranch.createMany({
      data: [
        { userId: actorA.id, branchId: branchA.id },
        { userId: actorA.id, branchId: branchA2.id },
        { userId: actorA2.id, branchId: branchA.id },
        { userId: actorB.id, branchId: branchB.id },
      ],
    });

    seedCustomer = await createCustomer("Seed Customer", "10000001");
    otherCustomer = await createCustomer("Other Customer", "10000002");
    serviceA = await prisma.service.create({
      data: { businessId: businessA.id, name: `${tag} Service`, pieces: 2, unitPrice: 125, isActive: true },
      select: { id: true },
    });
    const order = await createOrder({
      businessId: businessA.id,
      branchId: branchA.id,
      actorUserId: actorA.id,
      customerId: seedCustomer.id,
      items: [{ serviceId: serviceA.id, quantity: 1 }],
    });
    seedOrder = { id: order.id };
  }, 30000);

  beforeEach(async () => {
    await Promise.all([
      setPermissions(actorA, []),
      setPermissions(actorA2, []),
      setPermissions(actorB, []),
    ]);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("enforces current applied-replay permission, actor, business and branch before returning the stored result", async () => {
    await setPermissions(actorA, ["orders.create"]);
    await setPermissions(actorA2, ["orders.create"]);
    await setPermissions(actorB, ["orders.create"]);
    const customer = await createCustomer("Applied Result", "10000003");
    const order = await createOrder({
      businessId: businessA.id,
      branchId: branchA.id,
      actorUserId: actorA.id,
      customerId: customer.id,
      items: [{ serviceId: serviceA.id, quantity: 1 }],
    });
    const applied = await createOperation({
      businessId: businessA.id,
      branchId: branchA.id,
      actorUserId: actorA.id,
      operationType: "ORDER_CREATE",
      payload: orderPayload(customer.id),
      status: "APPLIED",
      resultId: order.id,
      attemptCount: 1,
      lastAttemptAt: new Date(Date.now() - 1000),
      processedAt: new Date(),
    });
    const initial = await prisma.offlineSyncOperation.findUniqueOrThrow({ where: { id: applied.id } });

    const allowed = await replay(actorA, branchA.id, applied.id);
    expect(allowed.status).toBe(200);
    expect(allowed.body.status).toBe("APPLIED");
    expect(allowed.body.result.id).toBe(order.id);

    await setPermissions(actorA, []);
    const deniedReplay = await replay(actorA, branchA.id, applied.id);
    const deniedGet = await getOperation(actorA, branchA.id, applied.id);
    expect(deniedReplay.status).toBe(403);
    expect(deniedGet.status).toBe(404);
    expect(JSON.stringify(deniedReplay.body)).not.toContain(order.id);
    expect(JSON.stringify(deniedGet.body)).not.toContain(order.id);

    const otherActor = await replay(actorA2, branchA.id, applied.id);
    const foreignBusiness = await replay(actorB, branchB.id, applied.id);
    const otherBranch = await replay(actorA, branchA2.id, applied.id);
    expect(otherActor.status).toBe(404);
    expect(foreignBusiness.status).toBe(404);
    expect(otherBranch.status).toBe(404);

    const unchanged = await prisma.offlineSyncOperation.findUniqueOrThrow({ where: { id: applied.id } });
    expect(unchanged.status).toBe(initial.status);
    expect(unchanged.resultId).toBe(initial.resultId);
    expect(unchanged.attemptCount).toBe(initial.attemptCount);
    expect(unchanged.updatedAt).toEqual(initial.updatedAt);

    await setPermissions(actorA, ["orders.create"]);
    const restored = await replay(actorA, branchA.id, applied.id);
    const repeated = await replay(actorA, branchA.id, applied.id);
    expect(restored.status).toBe(200);
    expect(repeated.status).toBe(200);
    expect(repeated.body.alreadyApplied).toBe(true);
    expect(restored.body.result.id).toBe(order.id);
    expect(repeated.body.result.id).toBe(order.id);
    expect(await prisma.order.count({ where: { businessId: businessA.id, branchId: branchA.id, customerId: customer.id } })).toBe(1);
    expect(await prisma.invoice.count({ where: { businessId: businessA.id, branchId: branchA.id, orderId: order.id } })).toBe(1);
  });

  it("filters sync GET, list rows and pagination counts by action permission, actor, business and branch", async () => {
    const create1 = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_CREATE", payload: orderPayload(seedCustomer.id),
    });
    const create2 = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_CREATE", payload: orderPayload(otherCustomer.id),
    });
    const transfer = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_UPDATE",
      payload: { action: "TRANSFER_CUSTOMER", orderId: seedOrder.id, customerId: otherCustomer.id },
    });
    const changeStatus = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_UPDATE",
      payload: { action: "UPDATE_STATUS", orderId: seedOrder.id, status: "IN_PROGRESS" },
    });
    const customerCreate = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "CUSTOMER_CREATE",
      payload: { name: `${tag} Pending Customer`, phone: "08090000001" },
    });
    const customerUpdate = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "CUSTOMER_UPDATE",
      payload: { customerId: seedCustomer.id, data: { name: `${tag} Changed Name` } },
    });
    const otherActorOperation = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA2.id,
      operationType: "ORDER_CREATE", payload: orderPayload(seedCustomer.id),
    });
    const otherBranchOperation = await createOperation({
      businessId: businessA.id, branchId: branchA2.id, actorUserId: actorA.id,
      operationType: "ORDER_CREATE", payload: orderPayload(seedCustomer.id),
    });
    const foreignOperation = await createOperation({
      businessId: businessB.id, branchId: branchB.id, actorUserId: actorB.id,
      operationType: "ORDER_CREATE",
      payload: { customerId: seedCustomer.id, items: [{ serviceId: serviceA.id, quantity: 1 }] },
    });

    const categories: Array<{ permission: TestedPermission; ids: string[] }> = [
      { permission: "orders.create", ids: [create1.id, create2.id] },
      { permission: "orders.update", ids: [transfer.id] },
      { permission: "orders.change_status", ids: [changeStatus.id] },
      { permission: "customers.create", ids: [customerCreate.id] },
      { permission: "customers.update", ids: [customerUpdate.id] },
    ];

    for (const category of categories) {
      await setPermissions(actorA, [category.permission]);
      const firstPage = await request(app)
        .get("/api/v1/sync")
        .set(auth(actorA, branchA.id))
        .query({ status: "PENDING", page: 1, pageSize: 1 });
      expect(firstPage.status).toBe(200);
      expect(firstPage.body.pagination.total).toBe(category.ids.length);
      expect(firstPage.body.pagination.totalPages).toBe(category.ids.length);
      expect(firstPage.body.data).toHaveLength(1);
      expect(category.ids).toContain(firstPage.body.data[0].id);

      if (category.ids.length > 1) {
        const secondPage = await request(app)
          .get("/api/v1/sync")
          .set(auth(actorA, branchA.id))
          .query({ status: "PENDING", page: 2, pageSize: 1 });
        expect(secondPage.status).toBe(200);
        expect(secondPage.body.pagination.total).toBe(2);
        expect(secondPage.body.data).toHaveLength(1);
        expect(category.ids).toContain(secondPage.body.data[0].id);
        expect(secondPage.body.data[0].id).not.toBe(firstPage.body.data[0].id);
      }

      for (const id of category.ids) {
        const direct = await getOperation(actorA, branchA.id, id);
        expect(direct.status).toBe(200);
      }
      const forbiddenIds = [create1.id, transfer.id, changeStatus.id, customerCreate.id, customerUpdate.id]
        .filter((id) => !category.ids.includes(id));
      for (const id of forbiddenIds) {
        expect((await getOperation(actorA, branchA.id, id)).status).toBe(404);
      }
      expect((await getOperation(actorA, branchA.id, otherActorOperation.id)).status).toBe(404);
      expect((await getOperation(actorA, branchA.id, otherBranchOperation.id)).status).toBe(404);
      expect((await getOperation(actorB, branchB.id, foreignOperation.id)).status).toBe(404);
    }

    await setPermissions(actorA, ["orders.view"]);
    const viewOnly = await request(app)
      .get("/api/v1/sync")
      .set(auth(actorA, branchA.id))
      .query({ status: "PENDING", page: 1, pageSize: 100 });
    expect(viewOnly.status).toBe(200);
    expect(viewOnly.body.data).toEqual([]);
    expect(viewOnly.body.pagination.total).toBe(0);
    expect(viewOnly.body.pagination.totalPages).toBe(0);
    expect((await getOperation(actorA, branchA.id, create1.id)).status).toBe(404);

    await setPermissions(actorA, ["orders.create"]);
    expect((await getOperation(actorA, branchA.id, otherActorOperation.id)).status).toBe(404);
    expect((await getOperation(actorA, branchA.id, otherBranchOperation.id)).status).toBe(404);
    expect((await getOperation(actorB, branchB.id, create1.id)).status).toBe(404);
  });

  it("rolls back the order and invoice when PostgreSQL rejects the APPLIED sync update", async () => {
    await setPermissions(actorA, ["orders.create"]);

    const customer = await createCustomer("Rollback Failure", "10000008");
    const operation = await createOperation({
      businessId: businessA.id,
      branchId: branchA.id,
      actorUserId: actorA.id,
      operationType: "ORDER_CREATE",
      payload: orderPayload(customer.id),
    });

    const suffix = randomUUID().replaceAll("-", "");
    const functionName = `la_sync_rollback_${suffix}`;
    const triggerName = `la_sync_rollback_${suffix}`;
    let functionCreated = false;
    let triggerCreated = false;

    const ordersBefore = await prisma.order.count({
      where: {
        businessId: businessA.id,
        branchId: branchA.id,
        customerId: customer.id,
      },
    });
    const invoicesBefore = await prisma.invoice.count({
      where: { businessId: businessA.id, branchId: branchA.id },
    });

    try {
      await prisma.$executeRawUnsafe(`
        CREATE FUNCTION public."${functionName}"()
        RETURNS trigger
        LANGUAGE plpgsql
        AS $rollback$
        BEGIN
          IF NEW.id = TG_ARGV[0] AND NEW.status::text = 'APPLIED' THEN
            RAISE EXCEPTION 'LA_SYNC_TEST_FORCED_COMMIT_FAILURE'
              USING ERRCODE = 'P0001';
          END IF;
          RETURN NEW;
        END;
        $rollback$;
      `);
      functionCreated = true;

      await prisma.$executeRawUnsafe(`
        CREATE TRIGGER "${triggerName}"
        AFTER UPDATE ON public.offline_sync_operations
        FOR EACH ROW
        EXECUTE FUNCTION public."${functionName}"('${operation.id}');
      `);
      triggerCreated = true;

      const response = await replay(actorA, branchA.id, operation.id);

      expect(response.status).toBe(200);
      expect(response.body.status).toBe("FAILED");

      const persisted = await prisma.offlineSyncOperation.findUniqueOrThrow({
        where: { id: operation.id },
      });

      expect(persisted.status).toBe("FAILED");
      expect(persisted.resultId).toBeNull();
      expect(persisted.attemptCount).toBe(1);
      expect(persisted.lastError).toContain(
        "LA_SYNC_TEST_FORCED_COMMIT_FAILURE",
      );

      expect(await prisma.order.count({
        where: {
          businessId: businessA.id,
          branchId: branchA.id,
          customerId: customer.id,
        },
      })).toBe(ordersBefore);

      expect(await prisma.invoice.count({
        where: { businessId: businessA.id, branchId: branchA.id },
      })).toBe(invoicesBefore);
    } finally {
      if (triggerCreated) {
        await prisma.$executeRawUnsafe(`
          DROP TRIGGER IF EXISTS "${triggerName}"
          ON public.offline_sync_operations;
        `);
      }

      if (functionCreated) {
        await prisma.$executeRawUnsafe(`
          DROP FUNCTION IF EXISTS public."${functionName}"();
        `);
      }
    }
  });

  it("does not claim a PROCESSING operation while its PostgreSQL lease is active", async () => {
    await setPermissions(actorA, ["orders.create"]);
    const customer = await createCustomer("Active Lease", "10000004");
    const lastAttemptAt = new Date();
    const operation = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_CREATE", payload: orderPayload(customer.id),
      status: "PROCESSING", attemptCount: 3, lastAttemptAt,
    });
    const invoicesBeforeReplay = await prisma.invoice.count({ where: { businessId: businessA.id, branchId: branchA.id } });

    const response = await replay(actorA, branchA.id, operation.id);
    expect(response.status).toBe(409);
    const persisted = await prisma.offlineSyncOperation.findUniqueOrThrow({ where: { id: operation.id } });
    expect(persisted.status).toBe("PROCESSING");
    expect(persisted.attemptCount).toBe(3);
    expect(persisted.lastAttemptAt).toEqual(lastAttemptAt);
    expect(persisted.resultId).toBeNull();
    expect(await prisma.order.count({ where: { businessId: businessA.id, branchId: branchA.id, customerId: customer.id } })).toBe(0);
    expect(await prisma.invoice.count({ where: { businessId: businessA.id, branchId: branchA.id } })).toBe(invoicesBeforeReplay);
  });

  it("reclaims stale leases exactly once under concurrent requests and preserves order/invoice idempotency", async () => {
    await setPermissions(actorA, ["orders.create"]);
    const staleCustomer = await createCustomer("Stale Lease", "10000005");
    const stale = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_CREATE", payload: orderPayload(staleCustomer.id),
      status: "PROCESSING", attemptCount: 1, lastAttemptAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    const reclaimed = await replay(actorA, branchA.id, stale.id);
    expect(reclaimed.status).toBe(200);
    expect(reclaimed.body.status).toBe("APPLIED");
    expect(reclaimed.body.alreadyApplied).toBe(false);
    const staleResult = await assertSingleOrderAndInvoice(stale.id, staleCustomer.id);
    expect(staleResult.operation.attemptCount).toBe(2);
    const repeated = await replay(actorA, branchA.id, stale.id);
    expect(repeated.status).toBe(200);
    expect(repeated.body.alreadyApplied).toBe(true);
    await assertSingleOrderAndInvoice(stale.id, staleCustomer.id);

    const concurrentCustomer = await createCustomer("Concurrent Lease", "10000006");
    const concurrent = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_CREATE", payload: orderPayload(concurrentCustomer.id),
      status: "PROCESSING", attemptCount: 1, lastAttemptAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    const offlineOperationDelegate = prisma.offlineSyncOperation;
    const originalFindFirstMethod = offlineOperationDelegate.findFirst;
    const originalFindFirst = originalFindFirstMethod.bind(offlineOperationDelegate);
    const claimSnapshots: Array<{
      where: { id?: string; businessId?: string; branchId?: string };
      status: OfflineSyncStatus;
      actorUserId: string;
      lastAttemptAt: Date | null;
    }> = [];
    let releaseClaimBarrier!: () => void;
    const bothClaimsReached = new Promise<void>((resolve) => { releaseClaimBarrier = resolve; });
    const interceptClaimRead = (args: Parameters<typeof originalFindFirstMethod>[0]) => {
      const interceptedRead = async () => {
        if (!args) return originalFindFirst(args);
        const operation = await originalFindFirst(args);
        const where = args.where as { id?: string; businessId?: string; branchId?: string };
        // The initial authorization read has a select clause. The later full-row
        // read is the claim boundary: hold both callers after they have each
        // observed the same still-stale PROCESSING lease, before either UPDATE.
        if (where.id === concurrent.id && !args.select && operation) {
          claimSnapshots.push({
            where,
            status: operation.status,
            actorUserId: operation.actorUserId,
            lastAttemptAt: operation.lastAttemptAt,
          });
          if (claimSnapshots.length === 2) releaseClaimBarrier();
          await bothClaimsReached;
        }
        return operation;
      };
      return interceptedRead() as unknown as ReturnType<typeof prisma.offlineSyncOperation.findFirst>;
    };
    offlineOperationDelegate.findFirst = interceptClaimRead as typeof originalFindFirstMethod;
    let concurrentResponses: Awaited<ReturnType<typeof replay>>[];
    try {
      concurrentResponses = await Promise.all([
        replay(actorA, branchA.id, concurrent.id),
        replay(actorA, branchA.id, concurrent.id),
      ]);
    } finally {
      releaseClaimBarrier();
      offlineOperationDelegate.findFirst = originalFindFirstMethod;
    }
    expect(claimSnapshots).toHaveLength(2);
    for (const snapshot of claimSnapshots) {
      expect(snapshot.where).toEqual({ id: concurrent.id, businessId: businessA.id, branchId: branchA.id });
      expect(snapshot.status).toBe("PROCESSING");
      expect(snapshot.actorUserId).toBe(actorA.id);
      expect(snapshot.lastAttemptAt).toEqual(concurrent.lastAttemptAt);
    }
    expect(concurrentResponses.every((response) => response.status === 200 || response.status === 409)).toBe(true);
    expect(concurrentResponses.filter((response) => response.status === 200 && response.body.alreadyApplied === false)).toHaveLength(1);
    expect(concurrentResponses.filter((response) => response.status === 200 && response.body.alreadyApplied !== true)).toHaveLength(1);
    const concurrentResult = await assertSingleOrderAndInvoice(concurrent.id, concurrentCustomer.id);
    expect(concurrentResult.operation.attemptCount).toBe(2);
    expect(concurrentResult.operation.actorUserId).toBe(actorA.id);
    expect(concurrentResult.operation.businessId).toBe(businessA.id);
    expect(concurrentResult.operation.branchId).toBe(branchA.id);

    const orderCount = await prisma.order.count({ where: { businessId: businessA.id } });
    const invoiceCount = await prisma.invoice.count({ where: { businessId: businessA.id } });
    const invoices = await prisma.invoice.findMany({
      where: { businessId: businessA.id },
      include: { order: { select: { id: true, businessId: true, branchId: true } } },
    });
    expect(invoices).toHaveLength(invoiceCount);
    expect(invoices.every((invoice) => invoice.order.businessId === businessA.id && invoice.order.branchId === branchA.id)).toBe(true);
    expect(await prisma.order.count({ where: { businessId: businessA.id } })).toBe(orderCount);
  });

  it("prevents duplicate customer creation and retains rejected/conflicted operations unchanged", async () => {
    await setPermissions(actorA, ["customers.create", "orders.create"]);
    const customerPayload = { name: `${tag} Concurrent Customer`, phone: "08090000007" };
    const customerOperation = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "CUSTOMER_CREATE", payload: customerPayload,
    });
    const results = await Promise.all([
      replay(actorA, branchA.id, customerOperation.id),
      replay(actorA, branchA.id, customerOperation.id),
    ]);
    expect(results.every((response) => response.status === 200 || response.status === 409), JSON.stringify(results.map((response) => ({ status: response.status, body: response.body })))).toBe(true);
    expect(results.filter((response) => response.status === 200 && response.body.alreadyApplied === false)).toHaveLength(1);
    expect(await prisma.customer.count({ where: { businessId: businessA.id, phone: customerPayload.phone } })).toBe(1);
    expect((await replay(actorA, branchA.id, customerOperation.id)).status).toBe(200);
    expect(await prisma.customer.count({ where: { businessId: businessA.id, phone: customerPayload.phone } })).toBe(1);

    const rejected = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_CREATE", payload: orderPayload(seedCustomer.id),
      status: "REJECTED", attemptCount: 2, lastAttemptAt: new Date(Date.now() - 60_000),
      lastError: "Customer not found", resultId: null,
    });
    const conflicted = await createOperation({
      businessId: businessA.id, branchId: branchA.id, actorUserId: actorA.id,
      operationType: "ORDER_CREATE", payload: orderPayload(seedCustomer.id),
      status: "CONFLICT", attemptCount: 3, lastAttemptAt: new Date(Date.now() - 60_000),
      lastError: "Client payload changed", conflictReason: "Review required", resultId: null,
    });
    const rejectedBefore = await prisma.offlineSyncOperation.findUniqueOrThrow({ where: { id: rejected.id } });
    const conflictBefore = await prisma.offlineSyncOperation.findUniqueOrThrow({ where: { id: conflicted.id } });
    const invoicesBeforeTerminalReplay = await prisma.invoice.count({ where: { businessId: businessA.id, branchId: branchA.id } });
    expect((await replay(actorA, branchA.id, rejected.id)).body.status).toBe("REJECTED");
    expect((await replay(actorA, branchA.id, conflicted.id)).body.status).toBe("CONFLICT");
    const rejectedAfter = await prisma.offlineSyncOperation.findUniqueOrThrow({ where: { id: rejected.id } });
    const conflictAfter = await prisma.offlineSyncOperation.findUniqueOrThrow({ where: { id: conflicted.id } });
    expect(rejectedAfter).toEqual(rejectedBefore);
    expect(conflictAfter).toEqual(conflictBefore);
    expect(await prisma.order.count({ where: { businessId: businessA.id, branchId: branchA.id, customerId: seedCustomer.id } })).toBe(1);
    expect(await prisma.invoice.count({ where: { businessId: businessA.id, branchId: branchA.id } })).toBe(invoicesBeforeTerminalReplay);
  });
});
