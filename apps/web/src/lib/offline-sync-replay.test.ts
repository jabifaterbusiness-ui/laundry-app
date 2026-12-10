import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfflineSyncQueueEntry } from "./offline-sync-queue.js";

const mocks = vi.hoisted(() => {
  class TestApiError extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message);
      this.name = "ApiError";
    }
  }

  class TestNetworkError extends Error {
    constructor(message = "Unable to reach the server") {
      super(message);
      this.name = "NetworkError";
    }
  }

  return {
    apiFetch: vi.fn(),
    listOfflineSyncOperations: vi.fn(),
    getOfflineSyncOperation: vi.fn(),
    updateOfflineSyncOperation: vi.fn(),
    offlineSyncRetryDelayMs: vi.fn((attempt: number) => Math.min(15 * 60_000, 5_000 * 2 ** Math.max(0, attempt - 1))),
    OFFLINE_SYNC_MAX_AUTOMATIC_AGE_MS: 48 * 60 * 60 * 1000,
    OFFLINE_SYNC_REVIEW_REQUIRED_ERROR: "This operation was saved in an earlier browser session, so its age cannot be verified safely. Review it before retrying.",
    OFFLINE_SYNC_RUNTIME_ID: "test-runtime",
    ApiError: TestApiError,
    NetworkError: TestNetworkError,
  };
});

vi.mock("./api-client.js", () => ({
  apiFetch: mocks.apiFetch,
  ApiError: mocks.ApiError,
  NetworkError: mocks.NetworkError,
}));

vi.mock("./offline-sync-queue.js", () => ({
  listOfflineSyncOperations: mocks.listOfflineSyncOperations,
  getOfflineSyncOperation: mocks.getOfflineSyncOperation,
  updateOfflineSyncOperation: mocks.updateOfflineSyncOperation,
  offlineSyncRetryDelayMs: mocks.offlineSyncRetryDelayMs,
  OFFLINE_SYNC_MAX_AUTOMATIC_AGE_MS: mocks.OFFLINE_SYNC_MAX_AUTOMATIC_AGE_MS,
  OFFLINE_SYNC_REVIEW_REQUIRED_ERROR: mocks.OFFLINE_SYNC_REVIEW_REQUIRED_ERROR,
  OFFLINE_SYNC_RUNTIME_ID: mocks.OFFLINE_SYNC_RUNTIME_ID,
}));

import { recoverProcessingOfflineSyncOperation, replayOfflineSyncQueue, reviewOfflineSyncOperation } from "./offline-sync-replay.js";

function makeEntry(
  overrides: Partial<OfflineSyncQueueEntry> = {},
): OfflineSyncQueueEntry {
  return {
    id: 1,
    businessId: "business-1",
    branchId: "branch-1",
    actorUserId: "user-1",
    clientOperationId: "client-op-1",
    serverOperationId: "server-operation-1",
    operationType: "CUSTOMER_CREATE",
    payloadVersion: 1,
    payload: {
      name: "Test Customer",
      phone: "08000000000",
    },
    correlationId: null,
    status: "PENDING",
    attemptCount: 0,
    lastAttemptAt: null,
    lastError: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    runtimeId: "test-runtime",
    createdAtMonotonic: performance.now(),
    lastAttemptMonotonic: null,
    ...overrides,
  };
}

const context = {
  businessId: "business-1",
  branchId: "branch-1",
  userId: "user-1",
  accessToken: "access-token",
};

beforeEach(() => {
  vi.clearAllMocks();

  mocks.listOfflineSyncOperations.mockResolvedValue([]);
  mocks.updateOfflineSyncOperation.mockResolvedValue(undefined);
});

afterEach(() => vi.restoreAllMocks());

describe("replayOfflineSyncQueue", () => {
  it("keeps an active PROCESSING row intact when the server returns the active-lease conflict", async () => {
    const processing = makeEntry({ status: "PROCESSING" });
    mocks.getOfflineSyncOperation.mockResolvedValue(processing);
    mocks.apiFetch.mockRejectedValue(new mocks.ApiError("Sync operation is already being processed", 409));
    await expect(recoverProcessingOfflineSyncOperation(processing.clientOperationId, context)).resolves.toEqual({ status: "PROCESSING" });
    expect(mocks.apiFetch).toHaveBeenCalledWith(`/sync/${processing.serverOperationId}/replay`, expect.objectContaining({ method: "POST", accessToken: context.accessToken, branchId: context.branchId }));
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(processing.id, expect.objectContaining({ status: "PROCESSING" }));
  });

  it("records an already applied server result without re-admission or duplicate replay", async () => {
    const processing = makeEntry({ status: "PROCESSING" });
    mocks.getOfflineSyncOperation.mockResolvedValue(processing);
    mocks.apiFetch.mockResolvedValue({ status: "APPLIED", operation: { id: processing.serverOperationId, status: "APPLIED", lastError: null, conflictReason: null }, result: { id: "order-saved", orderNumber: "00009" } });
    await expect(recoverProcessingOfflineSyncOperation(processing.clientOperationId, context)).resolves.toEqual({ status: "APPLIED", result: { id: "order-saved", orderNumber: "00009" } });
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(processing.id, { status: "APPLIED", lastError: null });
  });

  it.each([
    ["REJECTED", "Customer not found"],
    ["CONFLICT", "A matching customer exists"],
  ] as const)("retains the server %s state and explanation during processing recovery", async (status, reason) => {
    const processing = makeEntry({ status: "PROCESSING" });
    mocks.getOfflineSyncOperation.mockResolvedValue(processing);
    mocks.apiFetch.mockResolvedValue({ status, operation: { id: processing.serverOperationId, status, lastError: status === "REJECTED" ? reason : null, conflictReason: status === "CONFLICT" ? reason : null } });
    await expect(recoverProcessingOfflineSyncOperation(processing.clientOperationId, context)).resolves.toMatchObject({ status });
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(processing.id, { status, lastError: reason });
  });

  it("leaves PROCESSING work unchanged on a network failure", async () => {
    const processing = makeEntry({ status: "PROCESSING" });
    mocks.getOfflineSyncOperation.mockResolvedValue(processing);
    mocks.apiFetch.mockRejectedValue(new mocks.NetworkError());
    await expect(recoverProcessingOfflineSyncOperation(processing.clientOperationId, context)).rejects.toThrow();
    expect(mocks.updateOfflineSyncOperation).not.toHaveBeenCalled();
  });

  it("reviews an old operation with the server before making it replayable", async () => {
    const held = makeEntry({
      status: "CONFLICT",
      lastError: "This operation was saved in an earlier browser session, so its age cannot be verified safely. Review it before retrying.",
    });
    mocks.getOfflineSyncOperation.mockResolvedValue(held);
    mocks.apiFetch
      .mockResolvedValueOnce({ id: held.serverOperationId, status: "PENDING" })
      .mockResolvedValueOnce({ id: held.serverOperationId, status: "PENDING" })
      .mockResolvedValueOnce({ status: "APPLIED", operation: { id: held.serverOperationId, status: "APPLIED" } });

    await reviewOfflineSyncOperation(held.clientOperationId, context);

    expect(mocks.apiFetch).toHaveBeenNthCalledWith(1, "/sync", expect.objectContaining({
      method: "POST", accessToken: "access-token", branchId: "branch-1",
    }));
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(held.id, expect.objectContaining({ status: "PENDING", lastError: null }));
    expect(mocks.apiFetch).toHaveBeenLastCalledWith(`/sync/${held.serverOperationId}/replay`, expect.any(Object));
  });

  it("keeps review-required work held when the server does not confirm PENDING", async () => {
    const held = makeEntry({ status: "CONFLICT", lastError: mocks.OFFLINE_SYNC_REVIEW_REQUIRED_ERROR });
    mocks.getOfflineSyncOperation.mockResolvedValue(held);
    mocks.apiFetch
      .mockResolvedValueOnce({ id: held.serverOperationId, status: "APPLIED" })
      .mockResolvedValueOnce({ id: held.serverOperationId, status: "APPLIED" })
      .mockResolvedValueOnce({ status: "APPLIED", operation: { id: held.serverOperationId, status: "APPLIED" }, result: { id: "order-1" } });

    await reviewOfflineSyncOperation(held.clientOperationId, context);

    expect(mocks.apiFetch).toHaveBeenCalledTimes(3);
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(held.id, expect.objectContaining({ status: "APPLIED", lastError: null }));
    expect(mocks.apiFetch).toHaveBeenLastCalledWith(`/sync/${held.serverOperationId}/replay`, expect.any(Object));
  });
  it("replays pending operations in FIFO order", async () => {
    const first = makeEntry({
      id: 1,
      clientOperationId: "first",
      createdAt: Date.now() - 200,
    });

    const second = makeEntry({
      id: 2,
      clientOperationId: "second",
      serverOperationId: "server-operation-2",
      createdAt: Date.now() - 100,
    });

    mocks.listOfflineSyncOperations.mockResolvedValue([second, first]);

    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-1", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: {
          id: "server-1",
          status: "APPLIED",
          lastError: null,
          conflictReason: null,
        },
      })
      .mockResolvedValueOnce({ id: "server-operation-2", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: {
          id: "server-2",
          status: "APPLIED",
          lastError: null,
          conflictReason: null,
        },
      });

    const result = await replayOfflineSyncQueue(context);

    expect(result).toEqual({
      processed: 2,
      applied: 2,
      conflicts: 0,
      rejected: 0,
      failed: 0,
      skipped: 0,
    });

    expect(mocks.apiFetch).toHaveBeenNthCalledWith(
      2,
      "/sync/server-operation-1/replay",
      expect.objectContaining({
        method: "POST",
        accessToken: "access-token",
        branchId: "branch-1",
      }),
    );

    expect(mocks.apiFetch).toHaveBeenNthCalledWith(
      4,
      "/sync/server-operation-2/replay",
      expect.objectContaining({
        method: "POST",
        accessToken: "access-token",
        branchId: "branch-1",
      }),
    );
  });

  it("allows 24-hour operations but preserves 48-hour-old work for review", async () => {
    const now = 2 * 48 * 60 * 60 * 1000;
    const fresh = makeEntry({ id: 4, createdAtMonotonic: now - 24 * 60 * 60 * 1000 });
    const expired = makeEntry({ id: 5, clientOperationId: "old-operation", createdAtMonotonic: now - 48 * 60 * 60 * 1000 });
    mocks.listOfflineSyncOperations.mockResolvedValue([fresh, expired]);
    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-1", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: { id: "server-operation-1", status: "APPLIED" },
      });

    const result = await replayOfflineSyncQueue({ ...context, monotonicNow: () => now });

    expect(result).toMatchObject({ processed: 1, applied: 1, conflicts: 1 });
    expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(5, expect.objectContaining({
      status: "CONFLICT",
      lastError: expect.stringContaining("older than 48 hours"),
    }));
  });

  it("replays prior-session operations when their persisted age is under 48 hours", async () => {
    const now = Date.now();
    const entry = makeEntry({
      runtimeId: "prior-browser-runtime",
      createdAt: now - 24 * 60 * 60 * 1000,
    });
    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-prior", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: { id: "server-operation-prior", status: "APPLIED" },
      });

    const result = await replayOfflineSyncQueue({ ...context, now: () => now });

    expect(result).toMatchObject({ processed: 1, applied: 1, conflicts: 0 });
    expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
    expect(mocks.updateOfflineSyncOperation).not.toHaveBeenCalledWith(
      1,
      expect.objectContaining({ status: "CONFLICT" }),
    );
  });

  it("holds a prior-session operation with a materially future timestamp for review", async () => {
    const now = Date.now();
    const entry = makeEntry({
      runtimeId: "prior-browser-runtime",
      createdAt: now + 10 * 60 * 1000,
    });
    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);

    const result = await replayOfflineSyncQueue({ ...context, now: () => now });

    expect(result).toMatchObject({ processed: 0, conflicts: 1 });
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(1, {
      status: "CONFLICT",
      lastError: expect.stringContaining("clock changed"),
    });
  });

  it("admits an operation, persists the server UUID, and replays with the server identifier", async () => {
    const entry = makeEntry({
      serverOperationId: null,
      payload: {
        customerId: "customer-1",
        items: [{ serviceId: "service-1", quantity: 2, colors: ["Blue"] }],
      },
    });
    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-uuid", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: {
          id: "server-operation-uuid",
          status: "APPLIED",
          lastError: null,
          conflictReason: null,
        },
        result: { id: "order-1" },
      });

    const result = await replayOfflineSyncQueue(context);

    expect(result.applied).toBe(1);
    expect(mocks.apiFetch).toHaveBeenNthCalledWith(
      1,
      "/sync",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          clientOperationId: entry.clientOperationId,
          operationType: entry.operationType,
          payloadVersion: entry.payloadVersion,
          payload: entry.payload,
          correlationId: entry.correlationId,
        }),
      }),
    );
    expect(mocks.apiFetch).toHaveBeenNthCalledWith(
      2,
      "/sync/server-operation-uuid/replay",
      expect.any(Object),
    );
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(1, {
      serverOperationId: "server-operation-uuid",
    });
  });

  it("re-admits a known server operation with the original payload before replay", async () => {
    const entry = makeEntry({
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [{ serviceId: "service-1", quantity: 1 }] },
    });
    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch
      .mockResolvedValueOnce({ id: entry.serverOperationId, status: "APPLIED" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: { id: entry.serverOperationId, status: "APPLIED" },
        result: { id: "server-order-1", orderNumber: "00042" },
      });

    const result = await replayOfflineSyncQueue(context);

    expect(result.applied).toBe(1);
    expect(mocks.apiFetch).toHaveBeenNthCalledWith(1, "/sync", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        clientOperationId: entry.clientOperationId,
        operationType: entry.operationType,
        payloadVersion: entry.payloadVersion,
        payload: entry.payload,
        correlationId: entry.correlationId,
      }),
    }));
    expect(mocks.apiFetch).toHaveBeenNthCalledWith(2, `/sync/${entry.serverOperationId}/replay`, expect.any(Object));
  });

  it("loads only the active business and branch queue", async () => {
    await replayOfflineSyncQueue(context);

    expect(mocks.listOfflineSyncOperations).toHaveBeenCalledWith(
      "business-1",
      "branch-1",
      "PENDING",
      "user-1",
    );
  });

  it("leaves another actor's operation pending without replaying it", async () => {
    const otherActorEntry = makeEntry({ actorUserId: "user-2" });
    mocks.listOfflineSyncOperations.mockResolvedValue([otherActorEntry]);

    const result = await replayOfflineSyncQueue(context);

    expect(result).toMatchObject({ processed: 0, skipped: 1 });
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    expect(mocks.updateOfflineSyncOperation).not.toHaveBeenCalled();
  });

  it("replays a pending operation after its original actor authenticates", async () => {
    const originalActorEntry = makeEntry({ actorUserId: "user-1" });
    mocks.listOfflineSyncOperations.mockResolvedValue([originalActorEntry]);
    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-1", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: { id: "server-1", status: "APPLIED" },
      });

    const result = await replayOfflineSyncQueue(context);

    expect(result.applied).toBe(1);
    expect(mocks.apiFetch).toHaveBeenNthCalledWith(2,
      "/sync/server-operation-1/replay",
      expect.objectContaining({ accessToken: "access-token", branchId: "branch-1" }),
    );
  });

  it("does not replay entries whose stored business or branch differs", async () => {
    mocks.listOfflineSyncOperations.mockResolvedValue([
      makeEntry({ businessId: "business-2" }),
      makeEntry({ id: 2, branchId: "branch-2" }),
    ]);

    const result = await replayOfflineSyncQueue(context);

    expect(result).toMatchObject({ processed: 0, skipped: 2 });
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    expect(mocks.updateOfflineSyncOperation).not.toHaveBeenCalled();
  });

  it("marks an applied operation as APPLIED locally", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);

    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-1", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: {
          id: "server-1",
          status: "APPLIED",
          lastError: null,
          conflictReason: null,
        },
        result: { id: "customer-1" },
      });

    const result = await replayOfflineSyncQueue(context);

    expect(result.applied).toBe(1);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ status: "APPLIED", lastError: null, attemptCount: 1 }),
    );
  });

  it("retains a conflict locally", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);

    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-1", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "CONFLICT",
        operation: {
          id: "server-1",
          status: "CONFLICT",
          lastError: null,
          conflictReason: "Customer already exists",
        },
      });

    const result = await replayOfflineSyncQueue(context);

    expect(result.conflicts).toBe(1);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        status: "CONFLICT",
        lastError: "Customer already exists",
        attemptCount: 1,
      }),
    );
  });

  it("retains a rejected operation locally", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);

    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-1", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "REJECTED",
        operation: {
          id: "server-1",
          status: "REJECTED",
          lastError: "Customer no longer exists",
          conflictReason: null,
        },
      });

    const result = await replayOfflineSyncQueue(context);

    expect(result.rejected).toBe(1);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        status: "REJECTED",
        lastError: "Customer no longer exists",
        attemptCount: 1,
      }),
    );
  });

  it("returns temporary network failures to PENDING for retry", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch.mockRejectedValue(new mocks.NetworkError());

    const result = await replayOfflineSyncQueue(context);

    expect(result.failed).toBe(1);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        status: "PENDING",
      }),
    );
  });

  it("returns HTTP 5xx failures to PENDING for retry", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch.mockRejectedValue(
      new mocks.ApiError("Server unavailable", 503),
    );

    const result = await replayOfflineSyncQueue(context);

    expect(result.failed).toBe(1);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        status: "PENDING",
        lastError: "Server unavailable",
      }),
    );
  });

  it("marks HTTP 403 as REJECTED", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch.mockRejectedValue(
      new mocks.ApiError("Permission denied", 403),
    );

    const result = await replayOfflineSyncQueue(context);

    expect(result.rejected).toBe(1);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(1, {
      status: "REJECTED",
      lastError: "Permission denied",
    });
  });

  it("marks HTTP 404 as REJECTED", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch.mockRejectedValue(
      new mocks.ApiError("Sync operation not found", 404),
    );

    const result = await replayOfflineSyncQueue(context);

    expect(result.rejected).toBe(1);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(1, {
      status: "REJECTED",
      lastError: "Sync operation not found",
    });
  });

  it("returns the verified in-progress HTTP 409 to PENDING for retry", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch.mockRejectedValue(
      new mocks.ApiError("Sync operation is already being processed", 409),
    );

    const result = await replayOfflineSyncQueue(context);

    expect(result.failed).toBe(1);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        status: "PENDING",
        attemptCount: 1,
        lastError: "Sync operation is already being processed",
      }),
    );
  });

  it("retains other HTTP 409 responses as visible conflicts without retrying", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch.mockRejectedValue(
      new mocks.ApiError(
        "Client operation ID is already used for a different sync operation",
        409,
      ),
    );

    const result = await replayOfflineSyncQueue(context);

    expect(result.conflicts).toBe(1);
    expect(result.failed).toBe(0);
    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(1, {
      status: "CONFLICT",
      lastError:
        "Client operation ID is already used for a different sync operation",
    });
  });

  it("waits for the persisted backoff before retrying pending work", async () => {
    const entry = makeEntry({
      attemptCount: 1,
      lastAttemptAt: Date.now() - 1_000,
      lastAttemptMonotonic: performance.now() - 1_000,
    });
    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);

    const result = await replayOfflineSyncQueue(context);

    expect(result).toMatchObject({ processed: 0, skipped: 1 });
    expect(mocks.apiFetch).not.toHaveBeenCalled();
  });

  it("stops automatic retries after the configured attempt limit and retains the operation", async () => {
    const entry = makeEntry({ attemptCount: 7 });
    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);
    mocks.apiFetch.mockRejectedValue(new mocks.NetworkError());

    await replayOfflineSyncQueue(context);

    expect(mocks.updateOfflineSyncOperation).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        status: "FAILED",
        attemptCount: 8,
        lastError: "Unable to reach the server",
      }),
    );
  });

  it("prevents concurrent replay workers", async () => {
    const entry = makeEntry();

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);

    let release!: () => void;

    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });

    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-1", status: "PENDING" })
      .mockImplementationOnce(async () => {
      await blocked;

      return {
        status: "APPLIED",
        operation: {
          id: "server-1",
          status: "APPLIED",
          lastError: null,
          conflictReason: null,
        },
      };
      });

    const firstRun = replayOfflineSyncQueue(context);

    await Promise.resolve();

    const secondResult = await replayOfflineSyncQueue(context);

    expect(secondResult).toEqual({
      processed: 0,
      applied: 0,
      conflicts: 0,
      rejected: 0,
      failed: 0,
      skipped: 0,
    });

    release();

    const firstResult = await firstRun;

    expect(firstResult.applied).toBe(1);
  });

  it("skips unsupported operation types", async () => {
    const entry = makeEntry({
      operationType: "ORDER_CREATE",
    });

    mocks.listOfflineSyncOperations.mockResolvedValue([entry]);

    mocks.apiFetch
      .mockResolvedValueOnce({ id: "server-operation-1", status: "PENDING" })
      .mockResolvedValueOnce({
        status: "APPLIED",
        operation: {
          id: "server-1",
          status: "APPLIED",
          lastError: null,
          conflictReason: null,
        },
      });

    const result = await replayOfflineSyncQueue(context);

    expect(result.processed).toBe(1);
    expect(result.applied).toBe(1);
  });
});
