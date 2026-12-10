import { apiFetch, ApiError, NetworkError } from "./api-client.js";
import {
  listOfflineSyncOperations,
  getOfflineSyncOperation,
  offlineSyncRetryDelayMs,
  OFFLINE_SYNC_MAX_AUTOMATIC_AGE_MS,
  OFFLINE_SYNC_REVIEW_REQUIRED_ERROR,
  OFFLINE_SYNC_RUNTIME_ID,
  updateOfflineSyncOperation,
  type OfflineSyncOperationStatus,
  type OfflineSyncQueueEntry,
} from "./offline-sync-queue.js";

const REPLAYABLE_OPERATION_TYPES = new Set([
  "ORDER_CREATE",
  "ORDER_UPDATE",
  "CUSTOMER_CREATE",
  "CUSTOMER_UPDATE",
]);

export interface ReplaySyncContext {
  businessId: string;
  branchId: string;
  userId: string;
  accessToken: string;
  now?: () => number;
  monotonicNow?: () => number;
}

export interface ReplayOperationResponse {
  status: "APPLIED" | "CONFLICT" | "REJECTED" | "FAILED";
  operation: {
    id: string;
    status: OfflineSyncOperationStatus;
    lastError?: string | null;
    conflictReason?: string | null;
  };
  result?: unknown;
}

interface SyncAdmissionResponse {
  id: string;
  status: OfflineSyncOperationStatus;
}

export interface ReplaySyncResult {
  processed: number;
  applied: number;
  conflicts: number;
  rejected: number;
  failed: number;
  skipped: number;
}

let replayWorkerRunning = false;
const MAX_AUTOMATIC_REPLAY_ATTEMPTS = 8;
const SYNC_OPERATION_IN_PROGRESS_MESSAGE =
  "Sync operation is already being processed";

function isReplayable(entry: OfflineSyncQueueEntry): boolean {
  return REPLAYABLE_OPERATION_TYPES.has(entry.operationType);
}

function belongsToReplayContext(
  entry: OfflineSyncQueueEntry,
  context: ReplaySyncContext,
): boolean {
  return (
    entry.businessId === context.businessId &&
    entry.branchId === context.branchId &&
    entry.actorUserId === context.userId
  );
}

function isRetryDue(entry: OfflineSyncQueueEntry, now: number): boolean {
  if (entry.lastAttemptAt === null || entry.attemptCount === 0) return true;
  if (entry.runtimeId !== OFFLINE_SYNC_RUNTIME_ID || entry.lastAttemptMonotonic == null) return false;
  const delayMs = offlineSyncRetryDelayMs(entry.attemptCount, entry.clientOperationId);
  return now - entry.lastAttemptMonotonic >= delayMs;
}

function isRetryableHttpError(error: unknown): boolean {
  if (error instanceof NetworkError) {
    return true;
  }

  if (error instanceof ApiError) {
    return (
      (error.status === 409 &&
        error.message === SYNC_OPERATION_IN_PROGRESS_MESSAGE) ||
      error.status === 429 ||
      error.status >= 500
    );
  }

  return false;
}

async function replayOne(
  entry: OfflineSyncQueueEntry,
  context: ReplaySyncContext,
): Promise<"APPLIED" | "CONFLICT" | "REJECTED" | "FAILED" | "SKIPPED"> {
  if (entry.id === undefined) {
    return "SKIPPED";
  }

  if (!isReplayable(entry)) {
    return "SKIPPED";
  }

  if (!belongsToReplayContext(entry, context)) {
    return "SKIPPED";
  }

  try {
    // Re-admit each retry with the original identity and payload. This
    // detects a changed local payload before replaying the server record.
    const admitted = await apiFetch<SyncAdmissionResponse>("/sync", {
      method: "POST",
      accessToken: context.accessToken,
      branchId: context.branchId,
      body: JSON.stringify({
        clientOperationId: entry.clientOperationId,
        operationType: entry.operationType,
        payloadVersion: entry.payloadVersion,
        payload: entry.payload,
        correlationId: entry.correlationId,
      }),
    });

    if (!admitted.id) {
      throw new Error("The server did not return an operation identifier");
    }

    const serverOperationId = admitted.id;
    if (serverOperationId !== entry.serverOperationId) {
      await updateOfflineSyncOperation(entry.id, {
        serverOperationId,
      });
    }

    const response = await apiFetch<ReplayOperationResponse>(
      `/sync/${encodeURIComponent(serverOperationId)}/replay`,
      {
        method: "POST",
        accessToken: context.accessToken,
        branchId: context.branchId,
      },
    );

    if (
      response.status !== "APPLIED" &&
      response.status !== "CONFLICT" &&
      response.status !== "REJECTED" &&
      response.status !== "FAILED"
    ) {
      return "FAILED";
    }

    await updateOfflineSyncOperation(entry.id, {
      status: response.status,
      attemptCount: entry.attemptCount + 1,
      lastAttemptAt: context.now?.() ?? Date.now(),
      lastAttemptMonotonic: context.monotonicNow?.() ?? performance.now(),
      lastError:
        response.operation.lastError ??
        (response.status === "CONFLICT"
          ? response.operation.conflictReason ?? null
          : null),
    });

    return response.status;
  } catch (error) {
    if (isRetryableHttpError(error)) {
      const attemptCount = entry.attemptCount + 1;
      await updateOfflineSyncOperation(entry.id, {
        status:
          attemptCount >= MAX_AUTOMATIC_REPLAY_ATTEMPTS
            ? "FAILED"
            : "PENDING",
        attemptCount,
        lastAttemptAt: context.now?.() ?? Date.now(),
        lastAttemptMonotonic: context.monotonicNow?.() ?? performance.now(),
        lastError:
          error instanceof Error
            ? error.message
            : "Temporary offline sync failure",
      });

      return "FAILED";
    }

    if (error instanceof ApiError) {
      if (error.status === 409) {
        await updateOfflineSyncOperation(entry.id, {
          status: "CONFLICT",
          lastError: error.message,
        });

        return "CONFLICT";
      }

      if ([400, 401, 403, 404, 422].includes(error.status)) {
        await updateOfflineSyncOperation(entry.id, {
          status: "REJECTED",
          lastError: error.message,
        });

        return "REJECTED";
      }

    }

    await updateOfflineSyncOperation(entry.id, {
      status: "FAILED",
      attemptCount: entry.attemptCount + 1,
      lastAttemptAt: context.now?.() ?? Date.now(),
      lastAttemptMonotonic: context.monotonicNow?.() ?? performance.now(),
      lastError:
        error instanceof Error ? error.message : "Offline sync replay failed",
    });

    return "FAILED";
  }
}

/**
 * Explicit recovery for an operation held because elapsed time could not be
 * verified. The original actor must be online; server admission rechecks
 * current tenant, branch, account, permission, payload and idempotency before
 * local state is made replayable.
 */
export async function reviewOfflineSyncOperation(
  clientOperationId: string,
  context: ReplaySyncContext,
): Promise<OfflineSyncOperationStatus | "SKIPPED"> {
  const entry = await getOfflineSyncOperation(context.businessId, clientOperationId);
  if (
    !entry ||
    entry.businessId !== context.businessId ||
    entry.branchId !== context.branchId ||
    entry.actorUserId !== context.userId ||
    entry.status !== "CONFLICT" ||
    (entry.lastError !== OFFLINE_SYNC_REVIEW_REQUIRED_ERROR &&
      !entry.lastError?.includes("older than 48 hours"))
  ) {
    throw new Error("This saved operation is not eligible for review in the current account and branch.");
  }

  const admitted = await apiFetch<SyncAdmissionResponse>("/sync", {
    method: "POST",
    accessToken: context.accessToken,
    branchId: context.branchId,
    body: JSON.stringify({
      clientOperationId: entry.clientOperationId,
      operationType: entry.operationType,
      payloadVersion: entry.payloadVersion,
      payload: entry.payload,
      correlationId: entry.correlationId,
    }),
  });

  if (!admitted.id) {
    throw new Error("The server did not confirm this operation's eligibility.");
  }

  await updateOfflineSyncOperation(entry.id!, { serverOperationId: admitted.id });
  if (admitted.status !== "PENDING") {
    if (admitted.status === "APPLIED") {
      // Retrieve the committed result through the idempotent replay endpoint;
      // the server returns the prior result without creating a duplicate.
      return replayOne({ ...entry, status: "PENDING", serverOperationId: admitted.id }, context);
    }
    await updateOfflineSyncOperation(entry.id!, {
      status: admitted.status,
      lastError: "The server reports this operation is not pending; review its server status before continuing.",
    });
    return admitted.status;
  }

  // Only after the server confirms PENDING may this explicit recovery action
  // return the retained row to the normal replay path.
  await updateOfflineSyncOperation(entry.id!, {
    status: "PENDING",
    lastError: null,
    runtimeId: OFFLINE_SYNC_RUNTIME_ID,
    createdAtMonotonic: context.monotonicNow?.() ?? performance.now(),
  });
  return replayOne({ ...entry, status: "PENDING", serverOperationId: admitted.id }, context);
}

/** Explicitly asks the server whether a saved PROCESSING lease can be resumed. */
export async function recoverProcessingOfflineSyncOperation(
  clientOperationId: string,
  context: ReplaySyncContext,
): Promise<{ status: OfflineSyncOperationStatus; result?: unknown }> {
  const entry = await getOfflineSyncOperation(context.businessId, clientOperationId);
  if (
    !entry ||
    entry.businessId !== context.businessId ||
    entry.branchId !== context.branchId ||
    entry.actorUserId !== context.userId ||
    entry.status !== "PROCESSING" ||
    !entry.serverOperationId
  ) {
    throw new Error("This processing operation is not available in the current account and branch.");
  }

  try {
    const response = await apiFetch<ReplayOperationResponse>(
      `/sync/${encodeURIComponent(entry.serverOperationId)}/replay`,
      {
        method: "POST",
        accessToken: context.accessToken,
        branchId: context.branchId,
      },
    );
    if (!["APPLIED", "CONFLICT", "REJECTED", "FAILED"].includes(response.status)) throw new Error("The server returned an unknown operation status.");
    await updateOfflineSyncOperation(entry.id!, {
      status: response.status,
      lastError: response.operation.lastError ?? response.operation.conflictReason ?? null,
    });
    return { status: response.status, ...(response.status === "APPLIED" && { result: response.result }) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      await updateOfflineSyncOperation(entry.id!, {
        status: "PROCESSING",
        lastError: "The server is still processing this operation. You can safely check again later.",
      });
      return { status: "PROCESSING" };
    }
    // Preserve PROCESSING and its idempotency key on network/auth failures.
    throw error;
  }
}

export async function replayOfflineSyncQueue(
  context: ReplaySyncContext,
): Promise<ReplaySyncResult> {
  if (replayWorkerRunning) {
    return {
      processed: 0,
      applied: 0,
      conflicts: 0,
      rejected: 0,
      failed: 0,
      skipped: 0,
    };
  }

  replayWorkerRunning = true;

  try {
    const entries = await listOfflineSyncOperations(
      context.businessId,
      context.branchId,
      "PENDING",
      context.userId,
    );
    const wallNow = context.now?.() ?? Date.now();
    const monotonicNow = context.monotonicNow?.() ?? performance.now();
    const unknownAge = entries.filter(
      (entry) => !Number.isFinite(entry.createdAt) ||
        (entry.runtimeId !== OFFLINE_SYNC_RUNTIME_ID &&
          wallNow + 5 * 60 * 1000 < entry.createdAt),
    );
    const aged = entries.filter((entry) => {
      if (unknownAge.includes(entry)) return false;
      const age = entry.runtimeId === OFFLINE_SYNC_RUNTIME_ID &&
        entry.createdAtMonotonic !== undefined
        ? monotonicNow - entry.createdAtMonotonic
        : wallNow - entry.createdAt;
      return age >= OFFLINE_SYNC_MAX_AUTOMATIC_AGE_MS;
    });
    const reviewRequired = [...unknownAge, ...aged];
    for (const entry of reviewRequired) {
      if (entry.id === undefined) continue;
      await updateOfflineSyncOperation(entry.id, {
        status: "CONFLICT",
        lastError: unknownAge.includes(entry)
          ? OFFLINE_SYNC_REVIEW_REQUIRED_ERROR
          : "This operation is older than 48 hours and needs review before it can be replayed.",
      });
    }
    const eligible = entries.filter((entry) => !reviewRequired.includes(entry));
    eligible.sort((a, b) => a.createdAt - b.createdAt);

    const result: ReplaySyncResult = {
      processed: 0,
      applied: 0,
      conflicts: reviewRequired.length,
      rejected: 0,
      failed: 0,
      skipped: 0,
    };

    for (const entry of eligible) {
      if (
        !isReplayable(entry) ||
        !belongsToReplayContext(entry, context) ||
        !isRetryDue(entry, context.monotonicNow?.() ?? performance.now())
      ) {
        result.skipped += 1;
        continue;
      }

      result.processed += 1;

      const status = await replayOne(entry, context);

      switch (status) {
        case "APPLIED":
          result.applied += 1;
          break;
        case "CONFLICT":
          result.conflicts += 1;
          break;
        case "REJECTED":
          result.rejected += 1;
          break;
        case "FAILED":
          result.failed += 1;
          break;
        case "SKIPPED":
          result.skipped += 1;
          break;
      }
    }

    return result;
  } finally {
    replayWorkerRunning = false;
  }
}
