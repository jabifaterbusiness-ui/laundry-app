import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfflineSyncManager } from "../../../src/components/offline-sync/OfflineSyncManager.js";
import { recoverProcessingOfflineSyncOperation, replayOfflineSyncQueue, reviewOfflineSyncOperation } from "../../../src/lib/offline-sync-replay.js";
import { getCurrentUser } from "../../../src/lib/auth-api.js";
import { useAuthStore } from "../../../src/state/auth-store.js";

const getCurrentUserMock = vi.hoisted(() => vi.fn());

vi.mock("../../../src/lib/offline-sync-replay.js", () => ({
  replayOfflineSyncQueue: vi.fn(),
  reviewOfflineSyncOperation: vi.fn(),
  recoverProcessingOfflineSyncOperation: vi.fn(),
}));

vi.mock("../../../src/lib/auth-api.js", () => ({
  getCurrentUser: getCurrentUserMock,
}));

vi.mock("../../../src/components/offline-sync/OfflineSyncStatusPanel.js", () => ({
  OfflineSyncStatusPanel: () => <div>Offline work status panel</div>,
}));

describe("OfflineSyncManager", () => {
  const replayMock = vi.mocked(replayOfflineSyncQueue);
  const reviewMock = vi.mocked(reviewOfflineSyncOperation);
  const recoverProcessingMock = vi.mocked(recoverProcessingOfflineSyncOperation);

  beforeEach(() => {
    vi.mocked(getCurrentUser).mockResolvedValue({
      id: "user-1",
      businessId: "business-1",
      branches: [{ id: "branch-1", name: "Main Branch" }],
      permissions: ["orders.view", "orders.create"],
    } as never);
    replayMock.mockResolvedValue({
      processed: 0,
      applied: 0,
      conflicts: 0,
      rejected: 0,
      failed: 0,
      skipped: 0,
    });

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });

    useAuthStore.setState({
      user: {
        id: "user-1",
        businessId: "business-1",
        email: "staff@example.com",
        firstName: "Staff",
        lastName: "User",
        role: "STAFF",
        branches: [
          {
            id: "branch-1",
            name: "Main Branch",
          },
        ],
      },
      accessToken: "token-1",
      refreshToken: "refresh-1",
      activeBranchId: "branch-1",
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().clearSession();
  });

  it("does not replay automatically after an authenticated render", async () => {
    render(<OfflineSyncManager />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(vi.mocked(getCurrentUser)).not.toHaveBeenCalled();
    expect(replayMock).not.toHaveBeenCalled();
  });

  it("does not replay automatically when the browser comes back online", async () => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    render(<OfflineSyncManager />);

    expect(replayMock).not.toHaveBeenCalled();

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });

    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });

    expect(vi.mocked(getCurrentUser)).not.toHaveBeenCalled();
    expect(replayMock).not.toHaveBeenCalled();
  });

  it("replays after an explicit retry request", async () => {
    render(<OfflineSyncManager />);

    await act(async () => {
      window.dispatchEvent(new Event("offline-sync:retry-requested"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(vi.mocked(getCurrentUser)).toHaveBeenCalledWith("token-1");
    expect(replayMock).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user?.permissions).toEqual(["orders.view", "orders.create"]);
  });

  it("revalidates the current actor before explicit review recovery", async () => {
    reviewMock.mockResolvedValue("APPLIED");
    render(<OfflineSyncManager />);
    const completion = vi.fn();
    window.addEventListener("offline-sync:recovery-complete", completion);

    await act(async () => {
      window.dispatchEvent(new CustomEvent("offline-sync:review-requested", {
        detail: { clientOperationId: "review-operation-1" },
      }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(vi.mocked(getCurrentUser)).toHaveBeenCalledWith("token-1");
    expect(reviewMock).toHaveBeenCalledWith("review-operation-1", expect.objectContaining({
      userId: "user-1",
      businessId: "business-1",
      branchId: "branch-1",
      accessToken: "token-1",
    }));
    expect(completion).toHaveBeenCalledWith(expect.objectContaining({
      type: "offline-sync:recovery-complete",
      detail: { status: "APPLIED" },
    }));
    expect(replayMock).not.toHaveBeenCalled();
    window.removeEventListener("offline-sync:recovery-complete", completion);
  });

  it("revalidates the actor and branch before explicit PROCESSING recovery", async () => {
    recoverProcessingMock.mockResolvedValue({ status: "APPLIED", result: { orderNumber: "00009" } });
    render(<OfflineSyncManager />);
    const completion = vi.fn();
    window.addEventListener("offline-sync:recovery-complete", completion);
    await act(async () => {
      window.dispatchEvent(new CustomEvent("offline-sync:processing-recovery-requested", { detail: { clientOperationId: "processing-operation-1" } }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(getCurrentUser).toHaveBeenCalledWith("token-1");
    expect(recoverProcessingMock).toHaveBeenCalledWith("processing-operation-1", expect.objectContaining({ userId: "user-1", businessId: "business-1", branchId: "branch-1", accessToken: "token-1" }));
    expect(completion).toHaveBeenCalledWith(expect.objectContaining({ detail: { status: "APPLIED", result: { orderNumber: "00009" } } }));
    window.removeEventListener("offline-sync:recovery-complete", completion);
  });

  it("does not replay when the refreshed account no longer has the selected branch", async () => {
    vi.mocked(getCurrentUser).mockResolvedValueOnce({
      id: "user-1",
      businessId: "business-1",
      branches: [],
      permissions: [],
    } as never);
    render(<OfflineSyncManager />);

    await act(async () => {
      window.dispatchEvent(new Event("offline-sync:retry-requested"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(replayMock).not.toHaveBeenCalled();
  });

  it("does not replay automatically when the authenticated user or branch changes", async () => {
    render(<OfflineSyncManager />);

    act(() => {
      useAuthStore.getState().clearSession();
    });

    await act(async () => {
      await Promise.resolve();
    });

    useAuthStore.setState({
      user: {
        id: "user-2",
        businessId: "business-1",
        email: "second@example.com",
        firstName: "Second",
        lastName: "User",
        role: "STAFF",
        branches: [
          { id: "branch-1", name: "Main Branch" },
          { id: "branch-2", name: "Second Branch" },
        ],
      },
      accessToken: "token-2",
      refreshToken: "refresh-2",
      activeBranchId: "branch-2",
    });

    expect(replayMock).not.toHaveBeenCalled();
  });

  it("does not replay without an access token", async () => {
    useAuthStore.setState({
      accessToken: null,
    });

    render(<OfflineSyncManager />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(replayMock).not.toHaveBeenCalled();
  });

  it("shows original-actor queue status in offline mode without replaying", async () => {
    useAuthStore.setState({ accessToken: null, offlineMode: true });

    render(<OfflineSyncManager />);

    expect(screen.getByText("Offline work status panel")).toBeInTheDocument();
    expect(replayMock).not.toHaveBeenCalled();
  });

  it("does not replay without an active branch", async () => {
    useAuthStore.setState({
      activeBranchId: null,
    });

    render(<OfflineSyncManager />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(replayMock).not.toHaveBeenCalled();
  });

  it("does not replay while offline", async () => {
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: false,
    });

    render(<OfflineSyncManager />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(replayMock).not.toHaveBeenCalled();
  });

  it("removes the explicit-sync listener when unmounted", async () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const { unmount } = render(<OfflineSyncManager />);

    unmount();

    expect(addSpy).toHaveBeenCalledWith("offline-sync:retry-requested", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith(
      "offline-sync:retry-requested",
      expect.any(Function),
    );

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });
});
