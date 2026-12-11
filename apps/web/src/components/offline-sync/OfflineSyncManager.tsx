import { useEffect } from "react";
import { recoverProcessingOfflineSyncOperation, replayOfflineSyncQueue, reviewOfflineSyncOperation } from "../../lib/offline-sync-replay.js";
import { getOfflineSyncRetryDelayMs } from "../../lib/offline-sync-queue.js";
import { getCurrentUser } from "../../lib/auth-api.js";
import { verifyOfflineClock } from "../../lib/offline-authorization.js";
import { useAuthStore } from "../../state/auth-store.js";
import { OfflineSyncStatusPanel } from "./OfflineSyncStatusPanel.js";

export function OfflineSyncManager() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const user = useAuthStore((state) => state.user);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const offlineMode = useAuthStore((state) => state.offlineMode);

  useEffect(() => {
    if (!offlineMode || !user?.email) return;
    let active = true;
    const verifyLease = async () => {
      try {
        await verifyOfflineClock(user.email);
      } catch (error) {
        if (!active) return;
        const message = error instanceof Error
          ? error.message
          : "Offline authorization could not be verified. Reconnect and sign in online.";
        useAuthStore.getState().clearSession();
        window.dispatchEvent(new CustomEvent("offline-sync:blocked", { detail: message }));
      }
    };
    void verifyLease();
    const timer = window.setInterval(() => void verifyLease(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [offlineMode, user?.email]);

  useEffect(() => {
  if (!accessToken || offlineMode || !user?.businessId || !user.id || !activeBranchId) {
      return;
    }

    const context = {
      businessId: user.businessId,
      branchId: activeBranchId,
      userId: user.id,
      accessToken,
    };

    let isMounted = true;
    let retryTimer: number | null = null;

    const replay = async () => {
      if (!navigator.onLine) {
        return;
      }

      try {
        const currentUser = await getCurrentUser(context.accessToken);
        const selectedBranchIsCurrent = currentUser.branches.some(
          (branch) => branch.id === context.branchId,
        );
        if (
          currentUser.id !== context.userId ||
          currentUser.businessId !== context.businessId ||
          !selectedBranchIsCurrent
        ) {
          window.dispatchEvent(new CustomEvent("offline-sync:blocked", {
            detail: "Current account and branch access could not be confirmed. Saved work remains on this device; contact your administrator before retrying.",
          }));
          return;
        }
        useAuthStore.getState().setUser(currentUser);
        await replayOfflineSyncQueue(context);
        window.dispatchEvent(new Event("offline-sync:changed"));

        if (!isMounted) return;
        if (retryTimer !== null) window.clearTimeout(retryTimer);

        const retryDelay = await getOfflineSyncRetryDelayMs(
          context.businessId,
          context.branchId,
          context.userId,
        );
        if (retryDelay !== null && isMounted) {
          retryTimer = window.setTimeout(() => void replay(), retryDelay);
        }
      } catch {
        window.dispatchEvent(new CustomEvent("offline-sync:blocked", {
          detail: "Current access could not be verified with the server. Saved work remains on this device; reconnect and sign in again before syncing.",
        }));
      }
    };

    window.addEventListener("offline-sync:retry-requested", replay);
    const review = async (event: Event) => {
      const detail = (event as CustomEvent<{ clientOperationId?: unknown }>).detail;
      if (typeof detail?.clientOperationId !== "string") return;
      if (!navigator.onLine) {
        window.dispatchEvent(new CustomEvent("offline-sync:blocked", {
          detail: "Reconnect and sign in again before reviewing saved work. The operation remains on this device.",
        }));
        return;
      }
      try {
        const currentUser = await getCurrentUser(context.accessToken);
        const selectedBranchIsCurrent = currentUser.branches.some(
          (branch) => branch.id === context.branchId,
        );
        if (currentUser.id !== context.userId || currentUser.businessId !== context.businessId || !selectedBranchIsCurrent) {
          throw new Error("Current account and branch access could not be confirmed. Saved work remains on this device.");
        }
        useAuthStore.getState().setUser(currentUser);
        const status = await reviewOfflineSyncOperation(detail.clientOperationId, context);
        window.dispatchEvent(new Event("offline-sync:changed"));
        window.dispatchEvent(new CustomEvent("offline-sync:recovery-complete", {
          detail: { status },
        }));
      } catch (error) {
        window.dispatchEvent(new CustomEvent("offline-sync:blocked", {
          detail: error instanceof Error ? error.message : "The operation could not be verified. Saved work remains on this device.",
        }));
      }
    };
    window.addEventListener("offline-sync:review-requested", review);
    const recoverProcessing = async (event: Event) => {
      const detail = (event as CustomEvent<{ clientOperationId?: unknown }>).detail;
      if (typeof detail?.clientOperationId !== "string") return;
      if (!navigator.onLine) {
        window.dispatchEvent(new CustomEvent("offline-sync:blocked", { detail: "Reconnect and sign in again before checking this saved operation. It remains on this device." }));
        return;
      }
      try {
        const currentUser = await getCurrentUser(context.accessToken);
        if (currentUser.id !== context.userId || currentUser.businessId !== context.businessId || !currentUser.branches.some((branch) => branch.id === context.branchId)) {
          throw new Error("Current account and branch access could not be confirmed. Saved work remains on this device.");
        }
        useAuthStore.getState().setUser(currentUser);
        const status = await recoverProcessingOfflineSyncOperation(detail.clientOperationId, context);
        window.dispatchEvent(new Event("offline-sync:changed"));
        window.dispatchEvent(new CustomEvent("offline-sync:recovery-complete", { detail: status }));
      } catch (error) {
        window.dispatchEvent(new CustomEvent("offline-sync:blocked", { detail: error instanceof Error ? error.message : "The operation could not be checked. Saved work remains on this device." }));
      }
    };
    window.addEventListener("offline-sync:processing-recovery-requested", recoverProcessing);

    return () => {
      isMounted = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.removeEventListener("offline-sync:retry-requested", replay);
      window.removeEventListener("offline-sync:review-requested", review);
      window.removeEventListener("offline-sync:processing-recovery-requested", recoverProcessing);
    };
  }, [accessToken, user?.id, user?.businessId, activeBranchId]);

  if ((!accessToken && !offlineMode) || !user?.businessId || !user.id || !activeBranchId) {
    return null;
  }

  return (
    <OfflineSyncStatusPanel
      businessId={user.businessId}
      branchId={activeBranchId}
      actorUserId={user.id}
      canSync={Boolean(accessToken && !offlineMode)}
    />
  );
}
