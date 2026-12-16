import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  encryptionKey: "0123456789abcdef".repeat(4),
  branches: new Set<string>(),
  credentials: new Map<string, { businessId: string; passwordCiphertext: string }>(),
}));

vi.mock("../../src/config/index.js", () => ({
  config: { backups: { get encryptionKey() { return state.encryptionKey; } } },
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    branch: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; businessId: string } }) =>
        state.branches.has(`${where.businessId}:${where.id}`) ? { id: where.id } : null),
    },
    branchBackupCredential: {
      findUnique: vi.fn(async ({ where }: { where: { branchId: string } }) => {
        const value = state.credentials.get(where.branchId);
        return value ? { ...value } : null;
      }),
      upsert: vi.fn(async ({ where, create, update }: {
        where: { branchId: string };
        create: { businessId: string; branchId: string; passwordCiphertext: string };
        update: { passwordCiphertext?: string };
      }) => {
        const current = state.credentials.get(where.branchId);
        if (current) {
          const next = { ...current, ...(update.passwordCiphertext ? { passwordCiphertext: update.passwordCiphertext } : {}) };
          state.credentials.set(where.branchId, next);
          return next;
        }
        state.credentials.set(where.branchId, create);
        return create;
      }),
    },
  },
}));

vi.mock("../../src/middleware/error-handler.js", () => ({
  AppError: class AppError extends Error {
    constructor(message: string, public readonly statusCode: number) { super(message); }
  },
}));

import {
  changeBranchRestorePassword,
  getBranchRestorePassword,
  verifyBranchRestorePassword,
} from "../../src/modules/migrations/branch-backup-restore-password.service.js";

describe("branch restore password service", () => {
  beforeEach(() => {
    state.encryptionKey = "0123456789abcdef".repeat(4);
    state.branches = new Set(["business-a:branch-a", "business-a:branch-b"]);
    state.credentials = new Map();
  });

  it("initializes and returns the same encrypted-at-rest password for concurrent requests", async () => {
    const values = await Promise.all([
      getBranchRestorePassword("business-a", "branch-a"),
      getBranchRestorePassword("business-a", "branch-a"),
      getBranchRestorePassword("business-a", "branch-a"),
    ]);
    expect(values.every((value) => value === values[0])).toBe(true);
    expect(values[0]).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(state.credentials.get("branch-a")?.passwordCiphertext).not.toContain(values[0]);
  });

  it("binds each password to its own branch", async () => {
    await changeBranchRestorePassword("business-a", "branch-a", "branch-secret-a-123");
    await changeBranchRestorePassword("business-a", "branch-b", "branch-secret-b-123");
    await expect(verifyBranchRestorePassword("business-a", "branch-a", "branch-secret-a-123")).resolves.toBeUndefined();
    await expect(verifyBranchRestorePassword("business-a", "branch-b", "branch-secret-a-123"))
      .rejects.toMatchObject({ statusCode: 403, message: "The restoration password is incorrect. Please contact management." });
  });

  it("uses the standard wrong-password message and rejects an unset password", async () => {
    await changeBranchRestorePassword("business-a", "branch-a", "branch-secret-a-123");
    await expect(verifyBranchRestorePassword("business-a", "branch-a", "wrong-password"))
      .rejects.toMatchObject({ statusCode: 403, message: "The restoration password is incorrect. Please contact management." });
    await expect(verifyBranchRestorePassword("business-a", "branch-b", "anything"))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  it("uses a distinct authenticated encryption context for each branch", async () => {
    await changeBranchRestorePassword("business-a", "branch-a", "branch-secret-a-123");
    await expect(verifyBranchRestorePassword("business-a", "branch-a", "branch-secret-a-123")).resolves.toBeUndefined();
    await expect(verifyBranchRestorePassword("business-b", "branch-a", "branch-secret-a-123")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("does not expose credentials for branches outside the business", async () => {
    await expect(getBranchRestorePassword("business-b", "branch-a")).rejects.toMatchObject({ statusCode: 404 });
  });
});
