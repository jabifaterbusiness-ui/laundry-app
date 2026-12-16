import { describe, expect, it, vi } from "vitest";
import { __branchBackupTestHooks } from "../../src/modules/migrations/branch-backup.service.js";

describe("branch backup scope guards", () => {
  it("binds every branch query to the selected business and branch", () => {
    expect(__branchBackupTestHooks.hydrateWhere({
      businessId: "__BUSINESS__",
      branchId: "__BRANCH__",
      customer: { ownerBranchId: "__BRANCH__" },
    }, "business-a", "branch-a")).toEqual({
      businessId: "business-a",
      branchId: "branch-a",
      customer: { ownerBranchId: "branch-a" },
    });
  });
  it("refuses to update an existing record owned by another branch", async () => {
    const tx = {
      order: {
        findUnique: vi.fn().mockResolvedValue({ id: "order-1", businessId: "business-a", branchId: "branch-b" }),
        update: vi.fn(),
        create: vi.fn(),
      },
    };
    await expect(__branchBackupTestHooks.upsertDirect(
      tx,
      "order",
      [{ id: "order-1", businessId: "business-a", branchId: "branch-a" }],
      "business-a",
      "branch-a",
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it("rejects backup rows whose own branch scope does not match the selected branch", async () => {
    const tx = { order: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() } };
    await expect(__branchBackupTestHooks.upsertDirect(
      tx,
      "order",
      [{ id: "order-1", businessId: "business-a", branchId: "branch-b" }],
      "business-a",
      "branch-a",
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.order.findUnique).not.toHaveBeenCalled();
  });

  it("refuses child rows that carry another business identifier", async () => {
    const tx = { orderItem: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() } };
    await expect(__branchBackupTestHooks.upsertChild(
      tx,
      "orderItem",
      [{ id: "item-1", businessId: "business-b", orderId: "branch-a-order" }],
      "orderId",
      new Set(["branch-a-order"]),
      "business-a",
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.orderItem.findUnique).not.toHaveBeenCalled();
  });

  it("restores branch membership by the user-and-branch unique key", async () => {
    const tx = { userBranch: {
      findUnique: vi.fn().mockResolvedValue({ id: "existing-membership" }),
      update: vi.fn(),
      create: vi.fn(),
    } };
    const result = await __branchBackupTestHooks.upsertUserBranches(tx, [{
      id: "backup-membership-id", userId: "user-1", branchId: "branch-a",
      staffAccessWindowEnabled: true, staffAccessStartTime: "08:00", staffAccessEndTime: "18:00",
    }], "branch-a");
    expect(result).toEqual({ created: 0, updated: 1 });
    expect(tx.userBranch.create).not.toHaveBeenCalled();
    expect(tx.userBranch.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_branchId: { userId: "user-1", branchId: "branch-a" } },
    }));
  });

  it("refuses child rows that reference a parent outside the branch payload", async () => {
    const tx = { orderItem: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() } };
    await expect(__branchBackupTestHooks.upsertChild(
      tx,
      "orderItem",
      [{ id: "item-1", orderId: "order-from-another-branch" }],
      "orderId",
      new Set(["branch-a-order"]),
      "business-a",
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.orderItem.findUnique).not.toHaveBeenCalled();
  });
});
