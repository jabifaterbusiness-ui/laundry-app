import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadOrderWorkspaceState,
  OrderWorkspaceStorageError,
  saveOrderWorkspaceState,
} from "./order-workspace-persistence.js";

const key = "laundry-app:sos-workspaces:business-1:user-1:branch-1";

async function makeKey() {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("order workspace persistence", () => {
  it("encrypts and restores work and references scoped to business, user, and branch", async () => {
    const encryptionKey = await makeKey();
    const workspaces = [{ id: "customer:1", draft: { lines: [] } }];
    const references = {
      customers: [{ id: "customer-1", name: "Synthetic customer" }],
      services: [{ id: "service-1", name: "Synthetic service" }],
    };

    await saveOrderWorkspaceState(
      "business-1", "user-1", "branch-1", workspaces as never,
      "customer:1", encryptionKey, references as never,
    );

    expect(localStorage.getItem(key)).not.toContain("Synthetic customer");
    await expect(loadOrderWorkspaceState("business-1", "user-1", "branch-1", encryptionKey))
      .resolves.toMatchObject({ workspaces, activeWorkspaceId: "customer:1", references });
    await expect(loadOrderWorkspaceState("business-1", "user-2", "branch-1", encryptionKey))
      .resolves.toBeNull();
  });

  it("rejects a different key without overwriting encrypted work", async () => {
    const encryptionKey = await makeKey();
    const otherKey = await makeKey();
    await saveOrderWorkspaceState("business-1", "user-1", "branch-1", [], null, encryptionKey);
    const original = localStorage.getItem(key);

    await expect(loadOrderWorkspaceState("business-1", "user-1", "branch-1", otherKey))
      .rejects.toBeInstanceOf(OrderWorkspaceStorageError);
    expect(localStorage.getItem(key)).toBe(original);
  });

  it("reports storage write failures without silently treating work as saved", async () => {
    const encryptionKey = await makeKey();
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    });

    await expect(saveOrderWorkspaceState("business-1", "user-1", "branch-1", [], null, encryptionKey))
      .rejects.toBeInstanceOf(OrderWorkspaceStorageError);
  });

  it("preserves and reports unreadable saved work instead of replacing it", async () => {
    const encryptionKey = await makeKey();
    localStorage.setItem(key, "not-json");

    await expect(loadOrderWorkspaceState("business-1", "user-1", "branch-1", encryptionKey))
      .rejects.toBeInstanceOf(OrderWorkspaceStorageError);
    expect(localStorage.getItem(key)).toBe("not-json");
  });

  it("reports a missing snapshot when its scope recovery marker remains", async () => {
    const encryptionKey = await makeKey();
    await saveOrderWorkspaceState("business-1", "user-1", "branch-1", [], null, encryptionKey);
    localStorage.removeItem(key);

    await expect(loadOrderWorkspaceState("business-1", "user-1", "branch-1", encryptionKey))
      .rejects.toThrow("Previously saved order work is missing");
    expect(localStorage.getItem(`${key}:recovery-marker`)).toBe("saved");
  });

  it("reports storage read failures", async () => {
    const encryptionKey = await makeKey();
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new DOMException("storage blocked", "SecurityError");
    });

    await expect(loadOrderWorkspaceState("business-1", "user-1", "branch-1", encryptionKey))
      .rejects.toBeInstanceOf(OrderWorkspaceStorageError);
  });
});
