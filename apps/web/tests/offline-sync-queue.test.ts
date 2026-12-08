import { afterEach, describe, expect, it, vi } from "vitest";
import { openDB } from "idb";
import {
  clearOfflineSyncQueue,
  enqueueOfflineSyncOperation,
  OFFLINE_SYNC_DB_NAME,
  OFFLINE_SYNC_STORE,
  getOfflineSyncOperation,
  listOfflineSyncOperations,
  listOfflineSyncOperationsForActor,
  retryOfflineSyncOperation,
  updateOfflineSyncOperation,
  offlineSyncRetryDelayMs,
} from "../src/lib/offline-sync-queue.js";

const BUSINESS_ID = "business-1";
const BRANCH_ID = "branch-1";
const USER_ID = "user-1";

afterEach(async () => {
  vi.restoreAllMocks();
  await clearOfflineSyncQueue(BUSINESS_ID, BRANCH_ID);
});

describe("offline-sync-queue", () => {
  it("uses stable bounded exponential retry delays with deterministic jitter", () => {
    const first = offlineSyncRetryDelayMs(1, "stable-operation");
    expect(first).toBeGreaterThanOrEqual(4_000);
    expect(first).toBeLessThanOrEqual(6_000);
    expect(offlineSyncRetryDelayMs(1, "stable-operation")).toBe(first);
    expect(offlineSyncRetryDelayMs(2, "stable-operation")).toBeGreaterThan(first);
    expect(offlineSyncRetryDelayMs(100, "stable-operation")).toBeLessThanOrEqual(15 * 60_000);
  });
  it("rejects missing tenant or actor context", async () => {
    await expect(
      enqueueOfflineSyncOperation({
        businessId: "",
        branchId: BRANCH_ID,
        actorUserId: USER_ID,
        clientOperationId: "invalid-context",
        operationType: "CUSTOMER_CREATE",
        payload: { name: "Invalid", phone: "08000000000" },
      }),
    ).rejects.toThrow("require business, branch, actor");
  });

  it("persists a supported operation in IndexedDB", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "client-op-1",
      operationType: "CUSTOMER_CREATE",
      serverOperationId: "server-op-1",
      payload: {
        name: "Test Customer",
        phone: "08012345678",
      },
    });

    expect(operation.id).toBeTypeOf("number");
    expect(operation.status).toBe("PENDING");
    expect(operation.attemptCount).toBe(0);

    const stored = await getOfflineSyncOperation(
      BUSINESS_ID,
      "client-op-1",
    );

    expect(stored?.payload).toEqual({
      name: "Test Customer",
      phone: "08012345678",
    });
    expect(stored?.serverOperationId).toBe("server-op-1");
  });

  it("does not duplicate the same client operation", async () => {
    const first = await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "client-op-2",
      operationType: "ORDER_CREATE",
      payload: {
        customerId: "customer-1",
        items: [],
      },
    });

    const second = await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "client-op-2",
      operationType: "ORDER_CREATE",
      payload: {
        customerId: "customer-1",
        items: [],
      },
    });

    expect(second.id).toBe(first.id);

    const pending = await listOfflineSyncOperations(
      BUSINESS_ID,
      BRANCH_ID,
    );

    expect(pending).toHaveLength(1);
  });

  it("keeps different businesses isolated", async () => {
    await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "business-1-op",
      operationType: "CUSTOMER_CREATE",
      payload: { name: "Business One", phone: "08000000001" },
    });

    await enqueueOfflineSyncOperation({
      businessId: "business-2",
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "business-2-op",
      operationType: "CUSTOMER_CREATE",
      payload: { name: "Business Two", phone: "08000000002" },
    });

    const businessOne = await listOfflineSyncOperations(
      BUSINESS_ID,
      BRANCH_ID,
    );

    expect(businessOne).toHaveLength(1);
    expect(businessOne[0]?.clientOperationId).toBe("business-1-op");
  });

  it("keeps different branches isolated", async () => {
    await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "branch-1-op",
      operationType: "CUSTOMER_CREATE",
      payload: { name: "Branch One", phone: "08000000001" },
    });

    await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: "branch-2",
      actorUserId: USER_ID,
      clientOperationId: "branch-2-op",
      operationType: "CUSTOMER_CREATE",
      payload: { name: "Branch Two", phone: "08000000002" },
    });

    const branchOne = await listOfflineSyncOperations(
      BUSINESS_ID,
      BRANCH_ID,
    );

    expect(branchOne).toHaveLength(1);
    expect(branchOne[0]?.clientOperationId).toBe("branch-1-op");
  });

  it("filters selected-actor operations without deleting another actor's pending work", async () => {
    await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "actor-a-op",
      operationType: "CUSTOMER_CREATE",
      payload: { name: "Actor A", phone: "08000000001" },
    });
    await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: "user-2",
      clientOperationId: "actor-b-op",
      operationType: "CUSTOMER_CREATE",
      payload: { name: "Actor B", phone: "08000000002" },
    });

    const actorA = await listOfflineSyncOperations(
      BUSINESS_ID,
      BRANCH_ID,
      "PENDING",
      USER_ID,
    );
    const allPending = await listOfflineSyncOperations(
      BUSINESS_ID,
      BRANCH_ID,
    );

    expect(actorA.map((entry) => entry.clientOperationId)).toEqual(["actor-a-op"]);
    expect(allPending).toHaveLength(2);
  });

  it("reports a missing queue database after an unresolved operation was recorded", async () => {
    await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "evicted-operation",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    const db = await openDB(OFFLINE_SYNC_DB_NAME);
    await db.clear(OFFLINE_SYNC_STORE);

    await expect(listOfflineSyncOperationsForActor(BUSINESS_ID, BRANCH_ID, USER_ID))
      .rejects.toMatchObject({ name: "OfflineSyncStorageError", kind: "missing" });
  });

  it("fails visibly on a corrupted queue record without deleting it", async () => {
    const db = await openDB(OFFLINE_SYNC_DB_NAME);
    const tx = db.transaction(OFFLINE_SYNC_STORE, "readwrite");
    await tx.store.put({ id: 999, businessId: BUSINESS_ID, branchId: BRANCH_ID, status: "PENDING" } as never);
    await tx.done;

    await expect(listOfflineSyncOperationsForActor(BUSINESS_ID, BRANCH_ID, USER_ID))
      .rejects.toMatchObject({ name: "OfflineSyncStorageError", kind: "corrupt" });
    expect(await db.get(OFFLINE_SYNC_STORE, 999)).toMatchObject({ status: "PENDING" });
  });

  it("reports quota failures instead of claiming that an order was queued", async () => {
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(() => {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    });

    await expect(enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "quota-operation",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    })).rejects.toMatchObject({
      name: "OfflineSyncStorageError",
      kind: "unavailable",
      message: expect.stringContaining("no local copy was saved"),
    });
  });

  it("does not report a queued order when the write transaction aborts after add succeeds", async () => {
    const originalAdd = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore["add"]>
    ) {
      const request = originalAdd.apply(this, args);
      request.addEventListener("success", () => this.transaction.abort());
      return request;
    });

    await expect(enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "aborted-transaction-operation",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    })).rejects.toMatchObject({
      name: "OfflineSyncStorageError",
      kind: "unavailable",
      message: expect.stringContaining("no local copy was saved"),
    });

    expect(await getOfflineSyncOperation(
      BUSINESS_ID,
      "aborted-transaction-operation",
    )).toBeUndefined();
  });

  it("filters operations by each supported queue status", async () => {
    const statuses = [
      "PENDING",
      "PROCESSING",
      "APPLIED",
      "CONFLICT",
      "REJECTED",
      "FAILED",
    ] as const;

    for (const [index, status] of statuses.entries()) {
      const operation = await enqueueOfflineSyncOperation({
        businessId: BUSINESS_ID,
        branchId: BRANCH_ID,
        actorUserId: USER_ID,
        clientOperationId: `status-op-${index}`,
        operationType: "CUSTOMER_CREATE",
        payload: { name: `Status ${status}`, phone: `080000000${index}` },
      });

      await updateOfflineSyncOperation(operation.id!, {
        status,
      });
    }

    for (const status of statuses) {
      const operations = await listOfflineSyncOperations(
        BUSINESS_ID,
        BRANCH_ID,
        status,
      );

      expect(operations).toHaveLength(1);
      expect(operations[0]?.status).toBe(status);
    }
  });

  it("updates retry state without changing the queued payload", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "retry-op",
      operationType: "CUSTOMER_UPDATE",
      payload: {
        customerId: "customer-1",
        data: { name: "Updated" },
      },
    });

    await updateOfflineSyncOperation(operation.id!, {
      status: "FAILED",
      attemptCount: 1,
      lastAttemptAt: Date.now(),
      lastError: "Network unavailable",
    });

    const updated = await getOfflineSyncOperation(
      BUSINESS_ID,
      "retry-op",
    );

    expect(updated?.status).toBe("FAILED");
    expect(updated?.attemptCount).toBe(1);
    expect(updated?.lastError).toBe("Network unavailable");
    expect(updated?.payload).toEqual({
      customerId: "customer-1",
      data: { name: "Updated" },
    });
  });

  it("lists every status only for the original actor and scope", async () => {
    const failed = await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "visible-failed",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    await updateOfflineSyncOperation(failed.id!, { status: "FAILED" });
    await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: "user-2",
      clientOperationId: "other-actor-pending",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-2", items: [] },
    });

    const visible = await listOfflineSyncOperationsForActor(
      BUSINESS_ID,
      BRANCH_ID,
      USER_ID,
    );

    expect(visible.map((entry) => [entry.clientOperationId, entry.status])).toEqual([
      ["visible-failed", "FAILED"],
    ]);
  });

  it("allows the original actor to retry retained failed work without changing its payload", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID,
      branchId: BRANCH_ID,
      actorUserId: USER_ID,
      clientOperationId: "retry-original-actor",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [{ serviceId: "s1", quantity: 2 }] },
    });
    await updateOfflineSyncOperation(operation.id!, {
      status: "FAILED",
      attemptCount: 8,
      lastAttemptAt: Date.now(),
    });

    await expect(
      retryOfflineSyncOperation(operation.id!, {
        businessId: BUSINESS_ID,
        branchId: BRANCH_ID,
        actorUserId: "user-2",
      }),
    ).resolves.toBe(false);
    await expect(
      retryOfflineSyncOperation(operation.id!, {
        businessId: BUSINESS_ID,
        branchId: BRANCH_ID,
        actorUserId: USER_ID,
      }),
    ).resolves.toBe(true);

    const retained = await getOfflineSyncOperation(
      BUSINESS_ID,
      "retry-original-actor",
    );
    expect(retained).toMatchObject({
      status: "PENDING",
      attemptCount: 0,
      lastAttemptAt: null,
      payload: { customerId: "customer-1", items: [{ serviceId: "s1", quantity: 2 }] },
    });
  });

  it("does not locally reset age-review work before server eligibility is checked", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: BUSINESS_ID, branchId: BRANCH_ID, actorUserId: USER_ID,
      clientOperationId: "review-required-operation", operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    await updateOfflineSyncOperation(operation.id!, {
      status: "CONFLICT",
      lastError: "This operation was saved in an earlier browser session, so its age cannot be verified safely. Review it before retrying.",
    });

    await expect(retryOfflineSyncOperation(operation.id!, {
      businessId: BUSINESS_ID, branchId: BRANCH_ID, actorUserId: USER_ID,
    })).resolves.toBe(false);
    await expect(getOfflineSyncOperation(BUSINESS_ID, "review-required-operation"))
      .resolves.toMatchObject({ status: "CONFLICT" });
  });
});
