import { afterEach, describe, expect, it, vi } from "vitest";
import { openDB } from "idb";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  clearOfflineSyncQueue,
  enqueueOfflineSyncOperation,
  retryOfflineSyncOperation,
  OFFLINE_SYNC_DB_NAME,
  OFFLINE_SYNC_STORE,
  updateOfflineSyncOperation,
} from "../../../src/lib/offline-sync-queue.js";
import { OfflineSyncStatusPanel } from "../../../src/components/offline-sync/OfflineSyncStatusPanel.js";

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  await clearOfflineSyncQueue();
});

describe("OfflineSyncStatusPanel", () => {
  it("shows retained unresolved work to its original actor and allows explicit retry", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "failed-panel",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    await updateOfflineSyncOperation(operation.id!, {
      status: "FAILED",
      lastError: "private raw diagnostics not shown",
    });

    render(
      <OfflineSyncStatusPanel
        businessId="business-panel"
        branchId="branch-panel"
        actorUserId="actor-panel"
      />,
    );

    expect(await screen.findByText("ORDER CREATE")).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent(/failed/);
    expect(screen.queryByText(/private raw diagnostics/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry as original user/i }));

    await waitFor(() => {
      expect(screen.getByRole("listitem")).toHaveTextContent(/pending/);
    });
    expect(screen.queryByRole("button", { name: /retry as original user/i })).not.toBeInTheDocument();
  });

  it("offers only an explicit recovery check for a retained PROCESSING operation", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: "business-panel", branchId: "branch-panel", actorUserId: "actor-panel",
      clientOperationId: "processing-panel", serverOperationId: "server-processing-panel",
      operationType: "ORDER_CREATE", payload: { customerId: "customer-1", items: [] },
    });
    await updateOfflineSyncOperation(operation.id!, { status: "PROCESSING" });
    const dispatch = vi.spyOn(window, "dispatchEvent");
    render(<OfflineSyncStatusPanel businessId="business-panel" branchId="branch-panel" actorUserId="actor-panel" />);
    expect(await screen.findByRole("listitem")).toHaveTextContent("processing");
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "offline-sync:processing-recovery-requested" }));
    fireEvent.click(screen.getByRole("button", { name: /check or recover as original user/i }));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: "offline-sync:processing-recovery-requested",
      detail: { clientOperationId: "processing-panel" },
    }));
  });

  it("keeps conflicted work visible for manual review", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "conflict-panel",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    await updateOfflineSyncOperation(operation.id!, { status: "CONFLICT" });

    render(
      <OfflineSyncStatusPanel
        businessId="business-panel"
        branchId="branch-panel"
        actorUserId="actor-panel"
      />,
    );

    expect(await screen.findByText(/review or resolve this conflict/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /download unresolved work/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry as original user/i })).not.toBeInTheDocument();
  });

  it("shows the applied recovery result after the resolved queue row disappears", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "applied-recovery-panel",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    await updateOfflineSyncOperation(operation.id!, { status: "APPLIED" });

    render(<OfflineSyncStatusPanel businessId="business-panel" branchId="branch-panel" actorUserId="actor-panel" />);
    await waitFor(() => expect(screen.queryByRole("listitem")).not.toBeInTheDocument());
    window.dispatchEvent(new CustomEvent("offline-sync:recovery-complete", {
      detail: { status: "APPLIED", result: { orderNumber: "00009" } },
    }));

    expect(await screen.findByRole("region", { name: "Offline work status" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/server applied this operation/i);
    expect(screen.getByRole("status")).toHaveTextContent(/Order #00009/);
    expect(screen.getByText(/no unresolved offline operations remain/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /download unresolved work/i })).not.toBeInTheDocument();
  });

  it("requires an explicit online action before syncing pending work", async () => {
    await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "pending-explicit-sync",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    const dispatch = vi.spyOn(window, "dispatchEvent");

    render(<OfflineSyncStatusPanel businessId="business-panel" branchId="branch-panel" actorUserId="actor-panel" />);

    const syncButton = await screen.findByRole("button", { name: /sync pending work/i });
    expect(syncButton).toBeEnabled();
    fireEvent.click(syncButton);

    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "offline-sync:retry-requested" }));
    expect(await screen.findByRole("status")).toHaveTextContent(/checking current account and branch access/i);
  });

  it("keeps the explicit sync action unavailable while offline", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "pending-offline-sync",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });

    render(<OfflineSyncStatusPanel businessId="business-panel" branchId="branch-panel" actorUserId="actor-panel" />);

    expect(await screen.findByRole("button", { name: /sync pending work/i })).toBeDisabled();
  });

  it("requires an explicit review request for unknown-age work without resetting it locally", async () => {
    const operation = await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "prior-session-op",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    await updateOfflineSyncOperation(operation.id!, {
      status: "CONFLICT",
      lastError: "This operation is outside the 48-hour automatic sync window or its age cannot be verified safely. Review it before retrying.",
    });

    render(<OfflineSyncStatusPanel businessId="business-panel" branchId="branch-panel" actorUserId="actor-panel" />);

    expect(await screen.findByText(/age cannot be verified safely/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Inspect saved operation"));
    expect(screen.getByText(/customer-1/)).toBeInTheDocument();
    const dispatch = vi.spyOn(window, "dispatchEvent");
    fireEvent.click(screen.getByRole("button", { name: /review and recover as original user/i }));

    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: "offline-sync:review-requested",
      detail: { clientOperationId: "prior-session-op" },
    }));
    expect(screen.getByRole("listitem")).toHaveTextContent(/conflict/);
    expect(await screen.findByRole("status")).toHaveTextContent(/checking current access and operation eligibility/i);
    expect(await retryOfflineSyncOperation(operation.id!, {
      businessId: "business-panel", branchId: "branch-panel", actorUserId: "actor-panel",
    })).toBe(false);
  });

  it("does not expose another actor's queue and reports missing stored work", async () => {
    await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "evicted-panel",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });

    const hidden = render(
      <OfflineSyncStatusPanel businessId="business-panel" branchId="branch-panel" actorUserId="other-actor" />,
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: "Offline work status" })).not.toBeInTheDocument());
    hidden.unmount();

    const db = await openDB(OFFLINE_SYNC_DB_NAME);
    await db.clear(OFFLINE_SYNC_STORE);
    render(
      <OfflineSyncStatusPanel businessId="business-panel" branchId="branch-panel" actorUserId="actor-panel" />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/missing from this browser's storage/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/cannot be restored from this device/i);
  });

  it("exports only the matching business, branch, and original actor rows", async () => {
    await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "included-export-operation",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-1", items: [] },
    });
    await enqueueOfflineSyncOperation({
      businessId: "other-business",
      branchId: "branch-panel",
      actorUserId: "actor-panel",
      clientOperationId: "other-business-operation",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-2", items: [] },
    });
    await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "other-branch",
      actorUserId: "actor-panel",
      clientOperationId: "other-branch-operation",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-3", items: [] },
    });
    await enqueueOfflineSyncOperation({
      businessId: "business-panel",
      branchId: "branch-panel",
      actorUserId: "other-actor",
      clientOperationId: "other-actor-operation",
      operationType: "ORDER_CREATE",
      payload: { customerId: "customer-4", items: [] },
    });

    const blobs: Blob[] = [];
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn((blob: Blob) => {
        blobs.push(blob);
        return "blob:offline-work";
      }),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    render(<OfflineSyncStatusPanel businessId="business-panel" branchId="branch-panel" actorUserId="actor-panel" />);
    expect(await screen.findAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /download unresolved work/i }));

    const exportedText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blobs[0]!);
    });
    const exported = JSON.parse(exportedText) as Array<{ clientOperationId: string }>;
    expect(exported.map((entry) => entry.clientOperationId)).toEqual(["included-export-operation"]);
  });
});
