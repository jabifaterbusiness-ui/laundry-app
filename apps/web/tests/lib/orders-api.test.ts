import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOrderWithOfflineQueue,
  updateOrderStatusWithOfflineQueue,
} from "../../src/lib/orders-api.js";
import { NetworkError } from "../../src/lib/api-client.js";
import {
  clearOfflineSyncQueue,
  listOfflineSyncOperationsForActor,
  listOfflineSyncOperations,
} from "../../src/lib/offline-sync-queue.js";
import { replayOfflineSyncQueue } from "../../src/lib/offline-sync-replay.js";

const auth = { accessToken: "token" };

const syncContext = {
  businessId: "business-1",
  branchId: "branch-1",
  actorUserId: "user-1",
};

const createInput = {
  customerId: "customer-1",
  items: [
    {
      serviceId: "service-1",
      quantity: 2,
    },
  ],
  garmentNote: "Handle carefully",
  internalNote: "Keep separate",
  expectedReadyAt: "2026-09-10T10:00:00.000Z",
};

describe("orders-api offline queue", () => {
  beforeEach(async () => {
    await clearOfflineSyncQueue();
    vi.restoreAllMocks();
  });

  it("queues ORDER_CREATE when the network is unavailable", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new NetworkError("Unable to reach the server"));

    const result = await createOrderWithOfflineQueue(
      createInput,
      auth,
      syncContext,
    );

    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected operation to be queued");

    expect(result.operation.operationType).toBe("ORDER_CREATE");
    expect(result.operation.businessId).toBe("business-1");
    expect(result.operation.branchId).toBe("branch-1");
    expect(result.operation.actorUserId).toBe("user-1");
    expect(result.operation.payload).toEqual(createInput);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const requestHeaders = fetchSpy.mock.calls[0]?.[1]?.headers as HeadersInit;
    const idempotencyKey = new Headers(requestHeaders).get("Idempotency-Key");

    const queued = await listOfflineSyncOperations(
      "business-1",
      "branch-1",
    );

    expect(queued).toHaveLength(1);
    expect(queued[0].operationType).toBe("ORDER_CREATE");
    expect(queued[0].clientOperationId).toBe(idempotencyKey);
  });

  it("persists an idempotency record before sending and marks a successful online order applied", async () => {
    const serverOperationId = "99999999-9999-4999-8999-999999999999";
    const order = { id: "order-1", orderNumber: "00001", customerId: "customer-1", items: [] };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ...order, syncOperationId: serverOperationId }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await createOrderWithOfflineQueue(createInput, auth, syncContext);

    expect(result).toMatchObject({ queued: false, order });
    const requestHeaders = fetchSpy.mock.calls[0]?.[1]?.headers as HeadersInit;
    const clientOperationId = new Headers(requestHeaders).get("Idempotency-Key");
    const applied = await listOfflineSyncOperations(
      "business-1",
      "branch-1",
      "APPLIED",
      "user-1",
    );
    expect(applied).toHaveLength(1);
    expect(applied[0]?.clientOperationId).toBe(clientOperationId);
    expect(applied[0]?.serverOperationId).toBe(serverOperationId);
  });

  it("queues ORDER_UPDATE for a status update when the network is unavailable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new NetworkError("Unable to reach the server"),
    );

    const result = await updateOrderStatusWithOfflineQueue(
      "order-1",
      "READY_FOR_PICKUP",
      auth,
      syncContext,
    );

    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected operation to be queued");

    expect(result.operation.operationType).toBe("ORDER_UPDATE");
    expect(result.operation.payload).toEqual({
      action: "UPDATE_STATUS",
      orderId: "order-1",

      status: "READY_FOR_PICKUP",
      notificationChoice: "NONE",
    });
  });

  it("preserves a management pickup override reason in the offline operation", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new NetworkError("Unable to reach the server"),
    );

    const result = await updateOrderStatusWithOfflineQueue(
      "order-2",
      "PICKED_UP",
      auth,
      syncContext,
      "Approved by branch manager after customer confirmation",
    );

    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected operation to be queued");
    expect(result.operation.payload).toEqual({
      action: "UPDATE_STATUS",
      orderId: "order-2",
      status: "PICKED_UP",
      pickupOverrideReason: "Approved by branch manager after customer confirmation",
      notificationChoice: "NONE",
    });
  });

  it("preserves the selected notification channel in the offline operation", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new NetworkError("Unable to reach the server"),
    );

    const result = await updateOrderStatusWithOfflineQueue(
      "order-3", "READY_FOR_PICKUP", auth, syncContext, undefined, "WHATSAPP",
    );

    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected operation to be queued");
    expect(result.operation.payload).toEqual({
      action: "UPDATE_STATUS",
      orderId: "order-3",
      status: "READY_FOR_PICKUP",
      notificationChoice: "WHATSAPP",
    });
  });

  it("keeps the same idempotency key when a server failure may have committed", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ error: { message: "Internal server error" } }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await createOrderWithOfflineQueue(createInput, auth, syncContext);

    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected operation to be queued");
    const requestHeaders = fetchSpy.mock.calls[0]?.[1]?.headers as HeadersInit;
    const idempotencyKey = new Headers(requestHeaders).get("Idempotency-Key");
    expect(idempotencyKey).toBe(result.operation.clientOperationId);
  });

  it("keeps an in-progress sync 409 pending and retries with the original operation ID", async () => {
    const operationId = "99999999-9999-4999-8999-999999999999";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: "Sync operation is already being processed" },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: operationId, status: "APPLIED" }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "APPLIED",
            operation: { id: operationId, status: "APPLIED" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const result = await createOrderWithOfflineQueue(createInput, auth, syncContext);
    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected operation to remain recoverable");

    const originalOperationId = result.operation.clientOperationId;
    const pending = await listOfflineSyncOperationsForActor(
      syncContext.businessId,
      syncContext.branchId,
      syncContext.actorUserId,
    );
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      clientOperationId: originalOperationId,
      status: "PENDING",
      payload: createInput,
    });

    const replay = await replayOfflineSyncQueue({
      businessId: syncContext.businessId,
      branchId: syncContext.branchId,
      userId: syncContext.actorUserId,
      accessToken: "token",
    });

    expect(replay.applied).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe("/api/v1/orders");
    expect(fetchSpy.mock.calls[1]?.[0]).toBe("/api/v1/sync");
    expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body))).toMatchObject({
      clientOperationId: originalOperationId,
      operationType: "ORDER_CREATE",
    });
    expect(fetchSpy.mock.calls[2]?.[0]).toBe(
      `/api/v1/sync/${operationId}/replay`,
    );
    const originalHeaders = fetchSpy.mock.calls[0]?.[1]?.headers as HeadersInit;
    expect(new Headers(originalHeaders).get("Idempotency-Key")).toBe(
      originalOperationId,
    );

    const finalEntries = await listOfflineSyncOperationsForActor(
      syncContext.businessId,
      syncContext.branchId,
      syncContext.actorUserId,
    );
    expect(finalEntries).toHaveLength(1);
    expect(finalEntries[0]).toMatchObject({
      clientOperationId: originalOperationId,
      serverOperationId: operationId,
      status: "APPLIED",
    });
    expect(fetchSpy.mock.calls.filter(([url]) => url === "/api/v1/orders")).toHaveLength(1);
  });

  it("keeps a permanent operation-ID 409 as a conflict for review", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message:
              "Client operation ID is already used for a different sync operation",
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await createOrderWithOfflineQueue(createInput, auth, syncContext);
    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected conflicted intent to remain saved");
    expect(result.operation.status).toBe("CONFLICT");

    const entries = await listOfflineSyncOperationsForActor(
      syncContext.businessId,
      syncContext.branchId,
      syncContext.actorUserId,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      clientOperationId: result.operation.clientOperationId,
      status: "CONFLICT",
      payload: createInput,
    });
  });

  it("keeps other 409 responses as permanent conflicts", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message: "Sync operation cannot be replayed from its current status",
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await createOrderWithOfflineQueue(createInput, auth, syncContext);
    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected conflicting intent to remain saved");
    expect(result.operation.status).toBe("CONFLICT");
    const entries = await listOfflineSyncOperationsForActor(
      syncContext.businessId,
      syncContext.branchId,
      syncContext.actorUserId,
    );
    expect(entries[0]?.status).toBe("CONFLICT");
  });

  it("recovers a committed order after its HTTP response is lost without issuing a second order create", async () => {
    const operationId = "99999999-9999-4999-8999-999999999999";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new NetworkError("Response connection was lost"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: operationId, status: "APPLIED" }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "APPLIED",
            operation: { id: operationId, status: "APPLIED" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const created = await createOrderWithOfflineQueue(createInput, auth, syncContext);
    expect(created.queued).toBe(true);
    if (!created.queued) throw new Error("Expected original order to remain recoverable");
    const stableId = created.operation.clientOperationId;

    const result = await replayOfflineSyncQueue({
      businessId: syncContext.businessId,
      branchId: syncContext.branchId,
      userId: syncContext.actorUserId,
      accessToken: "token",
    });

    expect(result.applied).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe("/api/v1/orders");
    expect(fetchSpy.mock.calls[1]?.[0]).toBe("/api/v1/sync");
    expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body))).toMatchObject({
      clientOperationId: stableId,
      operationType: "ORDER_CREATE",
    });
    expect(fetchSpy.mock.calls[2]?.[0]).toBe(`/api/v1/sync/${operationId}/replay`);
    const applied = await listOfflineSyncOperations(
      "business-1",
      "branch-1",
      "APPLIED",
      "user-1",
    );
    expect(applied).toHaveLength(1);
    expect(applied[0]?.clientOperationId).toBe(stableId);
    expect(applied[0]?.serverOperationId).toBe(operationId);
  });

  it("retains a rejected order response for review instead of dropping the local intent", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message: "Order not found",
          },
        }),
        {
          status: 404,
          headers: {
            "Content-Type": "application/json",
          },
        },
      ),
    );

    const result = await createOrderWithOfflineQueue(createInput, auth, syncContext);
    expect(result.queued).toBe(true);
    if (!result.queued) throw new Error("Expected rejected operation to remain queued");
    expect(result.operation.status).toBe("REJECTED");

    const queued = await listOfflineSyncOperationsForActor(
      "business-1",
      "branch-1",
      "user-1",
    );

    expect(queued).toHaveLength(1);
    expect(queued[0]?.status).toBe("REJECTED");
  });

  it("does not queue when the offline business/branch context is incomplete", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new NetworkError("Unable to reach the server"),
    );

    await expect(
      createOrderWithOfflineQueue(createInput, auth, {
        businessId: "",
        branchId: "branch-1",
        actorUserId: "user-1",
      }),
    ).rejects.toThrow(NetworkError);

    const queued = await listOfflineSyncOperations(
      "business-1",
      "branch-1",
    );

    expect(queued).toHaveLength(0);
  });
});
