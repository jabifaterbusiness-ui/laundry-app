import {
  DBSchema,
  IDBPDatabase,
  openDB,
} from "idb";

export const OFFLINE_SYNC_DB_NAME = "laundry-app-offline-sync";
export const OFFLINE_SYNC_DB_VERSION = 1;
export const OFFLINE_SYNC_STORE = "operations";
export const OFFLINE_SYNC_MAX_AUTOMATIC_AGE_MS = 48 * 60 * 60 * 1000;
// Keep this message stable: retry eligibility and the review UI use the same reason.
export const OFFLINE_SYNC_REVIEW_REQUIRED_ERROR = "This operation is outside the 48-hour automatic sync window or its age cannot be verified safely. Review it before retrying.";
export const OFFLINE_SYNC_RUNTIME_ID = crypto.randomUUID();
const RECOVERY_MARKER_PREFIX = "laundry-app:offline-sync-recovery";
const RETRY_BASE_DELAY_MS = 5_000;
const RETRY_MAX_DELAY_MS = 15 * 60_000;

export function offlineSyncRetryDelayMs(attemptCount: number, seed = "") {
  const exponent = Math.min(Math.max(attemptCount - 1, 0), 20);
  const capped = Math.min(RETRY_BASE_DELAY_MS * 2 ** exponent, RETRY_MAX_DELAY_MS);
  let hash = 2166136261;
  for (const character of `${seed}:${attemptCount}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  const random = (hash >>> 0) / 0xffffffff;
  return Math.min(RETRY_MAX_DELAY_MS, Math.round(capped * (0.8 + Math.min(Math.max(random, 0), 1) * 0.4)));
}

export type OfflineSyncOperationType =
  | "ORDER_CREATE"
  | "ORDER_UPDATE"
  | "CUSTOMER_CREATE"
  | "CUSTOMER_UPDATE";

export type OfflineSyncOperationStatus =
  | "PENDING"
  | "PROCESSING"
  | "APPLIED"
  | "CONFLICT"
  | "REJECTED"
  | "FAILED";

export interface OfflineSyncQueueEntry {
  id?: number;
  serverOperationId?: string | null;
  businessId: string;
  branchId: string;
  actorUserId: string;
  clientOperationId: string;
  operationType: OfflineSyncOperationType;
  payloadVersion: number;
  payload: unknown;
  correlationId: string | null;
  status: OfflineSyncOperationStatus;
  attemptCount: number;
  lastAttemptAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
  runtimeId?: string;
  createdAtMonotonic?: number;
  lastAttemptMonotonic?: number | null;
}

interface OfflineSyncDB extends DBSchema {
  operations: {
    key: number;
    value: OfflineSyncQueueEntry;
    indexes: {
      "by-business-branch-status": [
        string,
        string,
        OfflineSyncOperationStatus,
      ];
      "by-client-operation": [string, string];
      "by-created-at": number;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<OfflineSyncDB>> | null = null;

export class OfflineSyncStorageError extends Error {
  constructor(
    message: string,
    readonly kind: "missing" | "corrupt" | "unavailable",
  ) {
    super(message);
    this.name = "OfflineSyncStorageError";
  }
}

function recoveryMarkerKey(entry: Pick<OfflineSyncQueueEntry, "businessId" | "branchId" | "actorUserId">) {
  return `${RECOVERY_MARKER_PREFIX}:${entry.businessId}:${entry.branchId}:${entry.actorUserId}`;
}

function updateRecoveryMarker(
  entry: Pick<OfflineSyncQueueEntry, "businessId" | "branchId" | "actorUserId" | "clientOperationId">,
  unresolved: boolean,
) {
  if (typeof localStorage === "undefined") return;
  try {
    const key = recoveryMarkerKey(entry);
    const raw = localStorage.getItem(key);
    const ids = raw ? JSON.parse(raw) as unknown : [];
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) {
      // Preserve a malformed marker so the reader can fail visibly.
      return;
    }
    const next = unresolved
      ? [...new Set([...ids, entry.clientOperationId])]
      : ids.filter((id) => id !== entry.clientOperationId);
    if (next.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // The queue remains authoritative; this small marker only detects loss
    // when the browser still preserves localStorage after IndexedDB eviction.
  }
}

function hasRecoveryMarker(scope: Pick<OfflineSyncQueueEntry, "businessId" | "branchId" | "actorUserId">) {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(recoveryMarkerKey(scope)) !== null;
  } catch {
    return false;
  }
}

function validateStoredEntry(value: unknown): value is OfflineSyncQueueEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<OfflineSyncQueueEntry>;
  return typeof entry.businessId === "string" &&
    typeof entry.branchId === "string" &&
    typeof entry.actorUserId === "string" &&
    typeof entry.clientOperationId === "string" &&
    ["ORDER_CREATE", "ORDER_UPDATE", "CUSTOMER_CREATE", "CUSTOMER_UPDATE"].includes(entry.operationType ?? "") &&
    ["PENDING", "PROCESSING", "APPLIED", "CONFLICT", "REJECTED", "FAILED"].includes(entry.status ?? "") &&
    typeof entry.payloadVersion === "number" &&
    typeof entry.createdAt === "number" &&
    typeof entry.updatedAt === "number" &&
    typeof entry.attemptCount === "number";
}

function readStoredEntries(entries: unknown[]): OfflineSyncQueueEntry[] {
  if (entries.some((entry) => !validateStoredEntry(entry))) {
    throw new OfflineSyncStorageError(
      "Offline work storage contains unreadable records. No entries have been removed; keep this browser profile intact and reconnect before retrying.",
      "corrupt",
    );
  }
  return entries as OfflineSyncQueueEntry[];
}

function notifyQueueChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("offline-sync:changed"));
  }
}

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<OfflineSyncDB>(
      OFFLINE_SYNC_DB_NAME,
      OFFLINE_SYNC_DB_VERSION,
      {
        upgrade(db) {
          if (db.objectStoreNames.contains(OFFLINE_SYNC_STORE)) {
            return;
          }

          const store = db.createObjectStore(OFFLINE_SYNC_STORE, {
            keyPath: "id",
            autoIncrement: true,
          });

          store.createIndex("by-business-branch-status", [
            "businessId",
            "branchId",
            "status",
          ]);

          store.createIndex("by-client-operation", [
            "businessId",
            "clientOperationId",
          ]);

          store.createIndex("by-created-at", "createdAt");
        },
      },
    );
  }

  return dbPromise;
}

export interface EnqueueOfflineSyncInput {
  businessId: string;
  branchId: string;
  actorUserId: string;
  clientOperationId: string;
  operationType: OfflineSyncOperationType;
  payloadVersion?: number;
  serverOperationId?: string | null;
  payload: unknown;
  correlationId?: string | null;
}

const SUPPORTED_OFFLINE_OPERATION_TYPES = new Set<OfflineSyncOperationType>([
  "ORDER_CREATE",
  "ORDER_UPDATE",
  "CUSTOMER_CREATE",
  "CUSTOMER_UPDATE",
]);

function assertQueueInput(input: EnqueueOfflineSyncInput) {
  if (
    !input.businessId ||
    !input.branchId ||
    !input.actorUserId ||
    !input.clientOperationId
  ) {
    throw new Error("Offline sync operations require business, branch, actor, and client operation context");
  }

  if (!SUPPORTED_OFFLINE_OPERATION_TYPES.has(input.operationType)) {
    throw new Error(
      `Operation type ${input.operationType} is not supported for offline sync`,
    );
  }
}

export async function enqueueOfflineSyncOperation(
  input: EnqueueOfflineSyncInput,
): Promise<OfflineSyncQueueEntry> {
  assertQueueInput(input);

  try {
    const db = await getDb();
    const now = Date.now();

    const existing = await db
      .transaction(OFFLINE_SYNC_STORE, "readonly")
      .objectStore(OFFLINE_SYNC_STORE)
      .index("by-client-operation")
      .get([input.businessId, input.clientOperationId]);

    if (existing) return existing;

    const entry: OfflineSyncQueueEntry = {
      businessId: input.businessId,
      branchId: input.branchId,
      actorUserId: input.actorUserId,
      clientOperationId: input.clientOperationId,
      operationType: input.operationType,
      payloadVersion: input.payloadVersion ?? 1,
      serverOperationId: input.serverOperationId ?? null,
      payload: input.payload,
      correlationId: input.correlationId ?? null,
      status: "PENDING",
      attemptCount: 0,
      lastAttemptAt: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
      runtimeId: OFFLINE_SYNC_RUNTIME_ID,
      createdAtMonotonic: performance.now(),
      lastAttemptMonotonic: null,
    };

    const tx = db.transaction(OFFLINE_SYNC_STORE, "readwrite");
    const id = await tx.objectStore(OFFLINE_SYNC_STORE).add(entry);
    await tx.done;
    updateRecoveryMarker(entry, true);
    notifyQueueChanged();

    return { ...entry, id };
  } catch {
    throw new OfflineSyncStorageError(
      "The order was not saved because this browser could not store offline work. Reconnect before retrying; no local copy was saved.",
      "unavailable",
    );
  }
}

export async function listOfflineSyncOperations(
  businessId: string,
  branchId: string,
  status: OfflineSyncOperationStatus = "PENDING",
  actorUserId?: string,
): Promise<OfflineSyncQueueEntry[]> {
  const db = await getDb();

  const entries = readStoredEntries(await db
    .transaction(OFFLINE_SYNC_STORE, "readonly")
    .objectStore(OFFLINE_SYNC_STORE)
    .getAll());

  if (
    !entries.some((entry) => entry.businessId === businessId && entry.branchId === branchId &&
      (actorUserId === undefined || entry.actorUserId === actorUserId)) &&
    actorUserId !== undefined &&
    hasRecoveryMarker({ businessId, branchId, actorUserId })
  ) {
    throw new OfflineSyncStorageError(
      "Previously unresolved offline work is missing from this browser's storage. It cannot be restored from this device; keep the browser profile unchanged and contact support.",
      "missing",
    );
  }

  return entries.filter(
    (entry) =>
      entry.businessId === businessId &&
      entry.branchId === branchId &&
      (actorUserId === undefined || entry.actorUserId === actorUserId) &&
      entry.status === status,
  );
}

export async function listOfflineSyncOperationsForActor(
  businessId: string,
  branchId: string,
  actorUserId: string,
): Promise<OfflineSyncQueueEntry[]> {
  const db = await getDb();
  const entries = readStoredEntries(await db
    .transaction(OFFLINE_SYNC_STORE, "readonly")
    .objectStore(OFFLINE_SYNC_STORE)
    .getAll());
  const scopedEntries = entries.filter(
    (entry) => entry.businessId === businessId && entry.branchId === branchId && entry.actorUserId === actorUserId,
  );

  if (
    scopedEntries.length === 0 &&
    hasRecoveryMarker({ businessId, branchId, actorUserId })
  ) {
    throw new OfflineSyncStorageError(
      "Previously unresolved offline work is missing from this browser's storage. It cannot be restored from this device; keep the browser profile unchanged and contact support.",
      "missing",
    );
  }

  // Upgrade existing queue rows into the recovery marker so work created
  // before this safeguard can still be detected if IndexedDB is later lost.
  for (const entry of scopedEntries) updateRecoveryMarker(entry, entry.status !== "APPLIED");

  return scopedEntries.sort((a, b) => a.createdAt - b.createdAt);
}

export async function retryOfflineSyncOperation(
  id: number,
  context: { businessId: string; branchId: string; actorUserId: string },
): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction(OFFLINE_SYNC_STORE, "readwrite");
  const store = tx.objectStore(OFFLINE_SYNC_STORE);
  const entry = await store.get(id);

  if (
    !entry ||
    entry.businessId !== context.businessId ||
    entry.branchId !== context.branchId ||
    entry.actorUserId !== context.actorUserId ||
    (entry.status !== "FAILED" && entry.status !== "REJECTED" && entry.status !== "CONFLICT") ||
    (entry.status === "CONFLICT" && (
      entry.lastError === OFFLINE_SYNC_REVIEW_REQUIRED_ERROR ||
      entry.lastError?.includes("older than 48 hours")
    ))
  ) {
    await tx.done;
    return false;
  }

  await store.put({
    ...entry,
    status: "PENDING",
    attemptCount: 0,
    lastAttemptAt: null,
    lastAttemptMonotonic: null,
    runtimeId: OFFLINE_SYNC_RUNTIME_ID,
    createdAtMonotonic: performance.now(),
    updatedAt: Date.now(),
  });
  await tx.done;
  notifyQueueChanged();
  return true;
}

export async function getOfflineSyncRetryDelayMs(
  businessId: string,
  branchId: string,
  actorUserId: string,
): Promise<number | null> {
  const entries = await listOfflineSyncOperations(
    businessId,
    branchId,
    "PENDING",
    actorUserId,
  );
  const now = performance.now();
  const delays = entries
    .filter((entry) => entry.lastAttemptAt !== null && entry.attemptCount > 0)
    .map((entry) => {
      const retryDelay = offlineSyncRetryDelayMs(entry.attemptCount, entry.clientOperationId);
      if (entry.runtimeId !== OFFLINE_SYNC_RUNTIME_ID || entry.lastAttemptMonotonic == null) return 0;
      return Math.max(0, entry.lastAttemptMonotonic + retryDelay - now);
    });

  return delays.length > 0 ? Math.min(...delays) : null;
}

export async function getOfflineSyncOperation(
  businessId: string,
  clientOperationId: string,
): Promise<OfflineSyncQueueEntry | undefined> {
  const db = await getDb();

  return db
    .transaction(OFFLINE_SYNC_STORE, "readonly")
    .objectStore(OFFLINE_SYNC_STORE)
    .index("by-client-operation")
    .get([businessId, clientOperationId]);
}

export async function updateOfflineSyncOperation(
  id: number,
  update: Partial<
    Pick<
      OfflineSyncQueueEntry,
      | "status"
      | "serverOperationId"
      | "attemptCount"
      | "lastAttemptAt"
      | "lastError"
      | "updatedAt"
      | "lastAttemptMonotonic"
      | "runtimeId"
      | "createdAtMonotonic"
    >
  >,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(OFFLINE_SYNC_STORE, "readwrite");
  const store = tx.objectStore(OFFLINE_SYNC_STORE);

  const existing = await store.get(id);

  if (!existing) {
    throw new Error(`Offline sync operation ${id} was not found`);
  }

  await store.put({
    ...existing,
    ...update,
    updatedAt: update.updatedAt ?? Date.now(),
  });

  await tx.done;
  updateRecoveryMarker(existing, update.status !== "APPLIED");
  notifyQueueChanged();
}

export async function removeOfflineSyncOperation(
  id: number,
): Promise<void> {
  const db = await getDb();

  const tx = db.transaction(OFFLINE_SYNC_STORE, "readwrite");
  const store = tx.objectStore(OFFLINE_SYNC_STORE);
  const existing = await store.get(id);
  await store.delete(id);
  await tx.done;
  if (existing) updateRecoveryMarker(existing, false);
}

export async function clearOfflineSyncQueue(
  businessId?: string,
  branchId?: string,
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(OFFLINE_SYNC_STORE, "readwrite");
  const store = tx.objectStore(OFFLINE_SYNC_STORE);

  if (businessId === undefined && branchId === undefined) {
    await store.clear();
    await tx.done;
    clearRecoveryMarkers(`${RECOVERY_MARKER_PREFIX}:`);
    return;
  }

  if (!businessId || !branchId) {
    throw new Error(
      "Clearing a scoped offline sync queue requires both business and branch",
    );
  }

  const entries = await store.getAll();
  for (const entry of entries) {
    if (
      entry.businessId === businessId &&
      entry.branchId === branchId &&
      entry.id !== undefined
    ) {
      await store.delete(entry.id);
    }
  }

  await tx.done;
  clearRecoveryMarkers(`${RECOVERY_MARKER_PREFIX}:${businessId}:${branchId}:`);
}

function clearRecoveryMarkers(prefix: string) {
  if (typeof localStorage === "undefined") return;
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
      .filter((key): key is string => key?.startsWith(prefix) ?? false);
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Recovery markers are advisory; clearing test data must not mask DB results.
  }
}
