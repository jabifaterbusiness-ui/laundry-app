import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  encryptionKey: "0123456789abcdef".repeat(4),
  branches: new Map<string, string | null>(),
}));

vi.mock("../../src/config/index.js", () => ({
  config: { backups: { get encryptionKey() { return state.encryptionKey; } } },
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    branch: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; businessId: string } }) => {
        const key = `${where.businessId}:${where.id}`;
        return state.branches.has(key)
          ? { id: where.id, businessId: where.businessId, backupRestorePasswordCiphertext: state.branches.get(key) }
          : null;
      }),
      updateMany: vi.fn(async ({ where, data }: {
        where: { id: string; businessId: string; backupRestorePasswordCiphertext?: null };
        data: { backupRestorePasswordCiphertext: string };
      }) => {
        const key = `${where.businessId}:${where.id}`;
        if (!state.branches.has(key)) return { count: 0 };
        if (where.backupRestorePasswordCiphertext === null && state.branches.get(key) !== null) return { count: 0 };
        state.branches.set(key, data.backupRestorePasswordCiphertext);
        return { count: 1 };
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
    state.branches = new Map([
      ["business-a:branch-a", null],
      ["business-a:branch-b", null],
    ]);
  });

  it("initializes and returns the same encrypted-at-rest password for concurrent requests", async () => {
    const values = await Promise.all([
      getBranchRestorePassword("business-a", "branch-a"),
      getBranchRestorePassword("business-a", "branch-a"),
      getBranchRestorePassword("business-a", "branch-a"),
    ]);
    expect(values.every((value) => value === values[0])).toBe(true);
    expect(values[0]).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(state.branches.get("business-a:branch-a")).not.toContain(values[0]);
  });

  it("binds each password to its own branch", async () => {
    await changeBranchRestorePassword("business-a", "branch-a", "branch-secret-a-123");
    await changeBranchRestorePassword("business-a", "branch-b", "branch-secret-b-123");
    await expect(verifyBranchRestorePassword("business-a", "branch-a", "branch-secret-a-123")).resolves.toBeUndefined();
    await expect(verifyBranchRestorePassword("business-a", "branch-b", "branch-secret-a-123"))
      .rejects.toMatchObject({ statusCode: 403, message: "The restoration password is incorrect. Please contact management." });
  });

  it("uses a standard wrong-password message and rejects an unset password", async () => {
    await changeBranchRestorePassword("business-a", "branch-a", "branch-secret-a-123");
    await expect(verifyBranchRestorePassword("business-a", "branch-a", "wrong-password"))
      .rejects.toMatchObject({ statusCode: 403, message: "The restoration password is incorrect. Please contact management." });
    await expect(verifyBranchRestorePassword("business-a", "branch-b", "anything"))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  it("does not expose passwords for branches outside the business", async () => {
    await expect(getBranchRestorePassword("business-b", "branch-a")).rejects.toMatchObject({ statusCode: 404 });
  });
});
