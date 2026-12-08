import { useCallback, useEffect, useState } from "react";
import {
  listOfflineSyncOperationsForActor,
  OfflineSyncStorageError,
  retryOfflineSyncOperation,
  type OfflineSyncQueueEntry,
} from "../../lib/offline-sync-queue.js";

interface Props {
  businessId: string;
  branchId: string;
  actorUserId: string;
  canSync?: boolean;
}

const UNRESOLVED_STATUSES = new Set([
  "PENDING",
  "PROCESSING",
  "CONFLICT",
  "REJECTED",
  "FAILED",
]);

export function OfflineSyncStatusPanel({
  businessId,
  branchId,
  actorUserId,
  canSync = true,
}: Props) {
  const [operations, setOperations] = useState<OfflineSyncQueueEntry[]>([]);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [storageMessage, setStorageMessage] = useState("");
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [syncMessage, setSyncMessage] = useState("");
  const [recoveryMessage, setRecoveryMessage] = useState("");

  const refresh = useCallback(async () => {
    try {
      const entries = await listOfflineSyncOperationsForActor(
        businessId,
        branchId,
        actorUserId,
      );
      setOperations(
        entries.filter((entry) => UNRESOLVED_STATUSES.has(entry.status)),
      );
      setStorageUnavailable(false);
      setStorageMessage("");
    } catch (error) {
      setStorageUnavailable(true);
      const message = error instanceof OfflineSyncStorageError
        ? error.message
        : "Offline work could not be read from this browser. Keep this browser profile intact and reconnect before retrying.";
      setStorageMessage(message || "Offline work could not be read from this browser. Keep this browser profile intact and reconnect before retrying.");
    }
  }, [businessId, branchId, actorUserId]);

  useEffect(() => {
    void refresh();
    window.addEventListener("offline-sync:changed", refresh);
    window.addEventListener("online", refresh);
    const updateOnlineState = () => setIsOnline(navigator.onLine);
    const reportBlockedSync = (event: Event) => {
      const message = (event as CustomEvent<unknown>).detail;
      setSyncMessage(typeof message === "string"
        ? message
        : "Current access could not be verified. Saved work remains on this device.");
    };
    window.addEventListener("online", updateOnlineState);
    window.addEventListener("offline", updateOnlineState);
    window.addEventListener("offline-sync:blocked", reportBlockedSync);
    const reportRecovery = (event: Event) => {
      const detail = (event as CustomEvent<{ status?: unknown; result?: unknown }>).detail;
      const status = detail?.status;
      const messages: Record<string, string> = {
        APPLIED: "Recovery completed: the server applied this operation.",
        PENDING: "Recovery is pending. The operation remains saved for an explicit retry.",
        PROCESSING: "The server is processing this operation. Keep it saved and do not create a replacement.",
        CONFLICT: "Recovery found a conflict. The operation remains saved for review.",
        REJECTED: "The server rejected this operation. It remains saved and available for export.",
        FAILED: "Recovery failed temporarily. The operation remains saved for an explicit retry.",
        SKIPPED: "The operation was not replayed and remains saved on this device.",
      };
      const result = detail?.result && typeof detail.result === "object" ? detail.result as Record<string, unknown> : null;
      const reference = typeof result?.orderNumber === "string" ? ` Order #${result.orderNumber}.` : typeof result?.id === "string" ? ` Result ${result.id}.` : "";
      setRecoveryMessage(typeof status === "string" && messages[status]
        ? `${messages[status]}${status === "APPLIED" ? reference : ""}`
        : "Recovery finished. Check the saved operation status before continuing.");
      setSyncMessage("");
    };
    window.addEventListener("offline-sync:recovery-complete", reportRecovery);
    return () => {
      window.removeEventListener("offline-sync:changed", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("online", updateOnlineState);
      window.removeEventListener("offline", updateOnlineState);
      window.removeEventListener("offline-sync:blocked", reportBlockedSync);
      window.removeEventListener("offline-sync:recovery-complete", reportRecovery);
    };
  }, [refresh]);

  useEffect(() => {
    setSyncMessage("");
    setRecoveryMessage("");
  }, [businessId, branchId, actorUserId]);

  function requestSync() {
    setRecoveryMessage("");
    setSyncMessage("Checking current account and branch access before syncing saved work.");
    window.dispatchEvent(new Event("offline-sync:retry-requested"));
  }

  async function retry(entry: OfflineSyncQueueEntry) {
    if (entry.id === undefined) return;
    try {
      const changed = await retryOfflineSyncOperation(entry.id, {
        businessId,
        branchId,
        actorUserId,
      });
      if (changed) {
        await refresh();
        window.dispatchEvent(new Event("offline-sync:retry-requested"));
      }
    } catch {
      setStorageUnavailable(true);
    }
  }

  function review(entry: OfflineSyncQueueEntry) {
    setRecoveryMessage("");
    setSyncMessage("Checking current access and operation eligibility before recovery.");
    window.dispatchEvent(new CustomEvent("offline-sync:review-requested", {
      detail: { clientOperationId: entry.clientOperationId },
    }));
  }

  function recoverProcessing(entry: OfflineSyncQueueEntry) {
    setRecoveryMessage("");
    setSyncMessage("Checking the server processing lease. The saved operation will not be duplicated.");
    window.dispatchEvent(new CustomEvent("offline-sync:processing-recovery-requested", {
      detail: { clientOperationId: entry.clientOperationId },
    }));
  }

  function exportUnresolvedWork() {
    const data = new Blob(
      [JSON.stringify(operations, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(data);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `laundryangel-unresolved-work-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  if (operations.length === 0 && !storageUnavailable && !recoveryMessage && !syncMessage) return null;

  return (
    <section aria-label="Offline work status" className="offline-sync-status">
      <h2>Offline work status</h2>
      {storageUnavailable ? (
        <p role="alert">
          {storageMessage}
        </p>
      ) : (
        <>
          <p>
            {operations.length > 0
              ? "Unresolved operations stay on this device and are scoped to their original business, branch, and user."
              : "No unresolved offline operations remain."}
          </p>
          {operations.length > 0 ? <ul>
            {operations.map((entry) => (
              <li key={entry.id ?? entry.clientOperationId}>
                <strong>{entry.operationType.replaceAll("_", " ")}</strong>
                {" — "}{entry.status.toLowerCase()}
                {" — Created "}{new Date(entry.createdAt).toLocaleString()}
                <details>
                  <summary>Inspect saved operation</summary>
                  <pre>{JSON.stringify(entry.payload, null, 2)}</pre>
                </details>
                {entry.status === "PENDING" ? <span> — Waiting for an explicit online sync request.</span> : null}
                {entry.status === "PROCESSING" ? <><span> — The server is processing this operation; keep it saved and do not create a replacement.</span><button type="button" disabled={!isOnline || !canSync} onClick={() => recoverProcessing(entry)}>Check or recover as original user</button></> : null}
                {entry.status === "REJECTED" ? <span> — The server rejected this operation. Review the saved details or export it before retrying.</span> : null}
                {entry.status === "FAILED" ? <span> — A temporary replay attempt failed. The saved operation remains available for an explicit retry.</span> : null}
                {entry.status === "FAILED" || entry.status === "REJECTED" ? (
                  <button type="button" onClick={() => void retry(entry)}>
                    Retry as original user
                  </button>
                ) : null}
                {entry.status === "CONFLICT" &&
                (entry.lastError?.includes("age cannot be verified safely") ||
                  entry.lastError?.includes("older than 48 hours")) ? (
                  <button type="button" disabled={!isOnline || !canSync} onClick={() => review(entry)}>
                    Review and recover as original user
                  </button>
                ) : null}
                {entry.status === "CONFLICT" ? (
                  <span> — {entry.lastError?.includes("age cannot be verified safely") || entry.lastError?.includes("older than 48 hours")
                    ? entry.lastError
                    : "Review or resolve this conflict before creating a replacement."}</span>
                ) : null}
              </li>
            ))}
          </ul> : null}
          {operations.some((entry) => entry.status === "PENDING") ? (
            <button type="button" disabled={!isOnline || !canSync} onClick={requestSync}>
              Sync pending work
            </button>
          ) : null}
          {syncMessage ? <p role="status">{syncMessage}</p> : null}
          {recoveryMessage ? <p role="status">{recoveryMessage}</p> : null}
          {operations.length > 0 ? (
            <button type="button" onClick={exportUnresolvedWork}>
              Download unresolved work
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
