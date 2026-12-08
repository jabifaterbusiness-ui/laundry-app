import type { Customer } from "@laundry-app/shared";
import type { Service } from "./services-api.js";
import type { OrderWorkspace } from "../state/order-workspace-store.js";

const STORAGE_VERSION = 2;
const STORAGE_PREFIX = "laundry-app:sos-workspaces";

export interface SavedOrderWorkspaceState {
  version: typeof STORAGE_VERSION;
  savedAt: number;
  businessId: string;
  userId: string;
  branchId: string;
  workspaces: OrderWorkspace[];
  activeWorkspaceId: string | null;
  references?: { customers: Customer[]; services: Service[] };
}

export class OrderWorkspaceStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderWorkspaceStorageError";
  }
}

function storageKey(
  businessId: string,
  userId: string,
  branchId: string,
) {
  return `${STORAGE_PREFIX}:${businessId}:${userId}:${branchId}`;
}

function recoveryMarkerKey(
  businessId: string,
  userId: string,
  branchId: string,
) {
  return `${storageKey(businessId, userId, branchId)}:recovery-marker`;
}

function encode(value: Uint8Array) {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(value: string) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

export async function saveOrderWorkspaceState(
  businessId: string,
  userId: string,
  branchId: string,
  workspaces: OrderWorkspace[],
  activeWorkspaceId: string | null,
  encryptionKey: CryptoKey | null,
  references?: { customers: Customer[]; services: Service[] },
) {
  if (!encryptionKey) {
    throw new OrderWorkspaceStorageError(
      "Offline workspace encryption is unavailable. Sign in online before saving this work.",
    );
  }
  const snapshot: SavedOrderWorkspaceState = {
    version: STORAGE_VERSION,
    savedAt: Date.now(),
    businessId,
    userId,
    branchId,
    workspaces,
    activeWorkspaceId,
    ...(references ? { references } : {}),
  };

  try {
    const key = storageKey(businessId, userId, branchId);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(key) },
      encryptionKey,
      new TextEncoder().encode(JSON.stringify(snapshot)),
    );
    localStorage.setItem(key, JSON.stringify({
      format: "AES-GCM",
      version: STORAGE_VERSION,
      iv: encode(iv),
      ciphertext: encode(new Uint8Array(ciphertext)),
    }));
    localStorage.setItem(
      recoveryMarkerKey(businessId, userId, branchId),
      "saved",
    );
  } catch {
    throw new OrderWorkspaceStorageError(
      "The order workspace could not be saved in this browser. Keep this page open and reconnect before leaving.",
    );
  }
}

export async function loadOrderWorkspaceState(
  businessId: string,
  userId: string,
  branchId: string,
  encryptionKey: CryptoKey | null,
): Promise<SavedOrderWorkspaceState | null> {
  let raw: string | null;

  try {
    raw = localStorage.getItem(storageKey(businessId, userId, branchId));
  } catch {
    throw new OrderWorkspaceStorageError(
      "The saved order workspace could not be read from this browser.",
    );
  }

  if (!raw) {
    try {
      if (localStorage.getItem(recoveryMarkerKey(businessId, userId, branchId))) {
        throw new OrderWorkspaceStorageError(
          "Previously saved order work is missing from this browser's storage. It cannot be restored from this device; keep the browser profile intact and contact support.",
        );
      }
    } catch (error) {
      if (error instanceof OrderWorkspaceStorageError) throw error;
      throw new OrderWorkspaceStorageError(
        "The saved order workspace could not be checked in this browser.",
      );
    }
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed === "object" && parsed !== null &&
      "format" in parsed && parsed.format === "AES-GCM" &&
      "version" in parsed && parsed.version === STORAGE_VERSION &&
      "iv" in parsed && typeof parsed.iv === "string" &&
      "ciphertext" in parsed && typeof parsed.ciphertext === "string"
    ) {
      if (!encryptionKey) {
        throw new OrderWorkspaceStorageError(
          "The offline workspace is locked. Sign in with this account to unlock it.",
        );
      }
      try {
        const clear = await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: decode(parsed.iv),
            additionalData: new TextEncoder().encode(storageKey(businessId, userId, branchId)),
          },
          encryptionKey,
          decode(parsed.ciphertext),
        );
        return validateSnapshot(JSON.parse(new TextDecoder().decode(clear)), businessId, userId, branchId);
      } catch (error) {
        if (error instanceof OrderWorkspaceStorageError) throw error;
        throw new OrderWorkspaceStorageError(
          "The saved order workspace could not be unlocked. It has been preserved for recovery.",
        );
      }
    }

    const legacy = validateSnapshot(parsed, businessId, userId, branchId);
    if (!encryptionKey) {
      throw new OrderWorkspaceStorageError(
        "The saved order workspace needs an online sign-in before it can be protected.",
      );
    }
    await saveOrderWorkspaceState(
      businessId,
      userId,
      branchId,
      legacy.workspaces,
      legacy.activeWorkspaceId,
      encryptionKey,
      legacy.references,
    );
    return legacy;
  } catch (error) {
    if (error instanceof OrderWorkspaceStorageError) throw error;
    throw new OrderWorkspaceStorageError(
      "The saved order workspace is unreadable. It has been preserved for recovery.",
    );
  }
}

function validateSnapshot(
  parsed: unknown,
  businessId: string,
  userId: string,
  branchId: string,
): SavedOrderWorkspaceState {
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("version" in parsed) ||
      !([1, STORAGE_VERSION] as unknown[]).includes(parsed.version) ||
      !("businessId" in parsed) ||
      parsed.businessId !== businessId ||
      !("userId" in parsed) ||
      parsed.userId !== userId ||
      !("branchId" in parsed) ||
      parsed.branchId !== branchId ||
      !("workspaces" in parsed) ||
      !Array.isArray(parsed.workspaces) ||
      !("activeWorkspaceId" in parsed)
    ) {
      throw new OrderWorkspaceStorageError("The saved order workspace is unreadable. It has been preserved for recovery.");
    }

    return { ...parsed, version: STORAGE_VERSION } as SavedOrderWorkspaceState;
}

export function clearOrderWorkspaceState(
  businessId: string,
  userId: string,
  branchId: string,
) {
  try {
    localStorage.removeItem(storageKey(businessId, userId, branchId));
    localStorage.removeItem(recoveryMarkerKey(businessId, userId, branchId));
  } catch {
    throw new OrderWorkspaceStorageError(
      "The saved order workspace could not be cleared from this browser.",
    );
  }
}
