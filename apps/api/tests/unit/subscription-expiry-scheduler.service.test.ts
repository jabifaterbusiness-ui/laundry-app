import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
  subscription: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  subscriptionPeriod: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
  },
}));

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  duePeriods: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    $transaction: mocks.transaction,
    subscriptionPeriod: { findMany: mocks.duePeriods },
  },
}));

vi.mock("../../src/lib/logger.js", () => ({
  logger: { info: mocks.info, error: mocks.error },
}));

import { processExpiredSubscriptions } from "../../src/modules/subscriptions/subscription-expiry-scheduler.service.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.transaction.mockImplementation(async (callback: any) => callback(tx as never));
  mocks.duePeriods.mockResolvedValue([{ businessId: "biz-1" }]);
  tx.subscription.findUnique.mockResolvedValue({
    id: "sub-1",
    businessId: "biz-1",
    plan: "WEEKLY",
    status: "ACTIVE",
    startsAt: new Date("2026-12-01T00:00:00.000Z"),
    endsAt: new Date("2026-12-22T00:00:00.000Z"),
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    cancellationReason: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
  });
  tx.subscriptionPeriod.findMany.mockResolvedValue([]);
  tx.subscriptionPeriod.updateMany.mockResolvedValue({ count: 0 });
  tx.subscriptionPeriod.create.mockResolvedValue({ id: "period-1" });
  tx.subscription.update.mockImplementation(async ({ data }: any) => ({
    id: "sub-1",
    businessId: "biz-1",
    plan: data.plan ?? "WEEKLY",
    status: data.status ?? "ACTIVE",
    startsAt: data.startsAt ?? new Date("2026-12-01T00:00:00.000Z"),
    endsAt: data.endsAt ?? new Date("2026-12-22T00:00:00.000Z"),
    currentPeriodEndsAt: data.currentPeriodEndsAt ?? null,
    cancelAtPeriodEnd: false,
    cancelledAt: data.cancelledAt ?? null,
    cancellationReason: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-08T00:00:00.000Z"),
  }));
});

describe("subscription expiry scheduler", () => {
  it("activates a queued paid period when the active period expires", async () => {
    const now = new Date("2026-12-08T00:00:00.000Z");
    const active = {
      id: "period-1",
      businessId: "biz-1",
      subscriptionId: "sub-1",
      plan: "WEEKLY",
      status: "ACTIVE",
      startsAt: new Date("2026-12-01T00:00:00.000Z"),
      endsAt: now,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };
    const queued = {
      id: "period-2",
      businessId: "biz-1",
      subscriptionId: "sub-1",
      plan: "WEEKLY",
      status: "QUEUED",
      startsAt: now,
      endsAt: new Date("2026-12-15T00:00:00.000Z"),
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };

    tx.subscriptionPeriod.findMany
      .mockResolvedValueOnce([active, queued] as never)
      .mockResolvedValueOnce([queued] as never);
    tx.subscriptionPeriod.updateMany
      .mockResolvedValueOnce({ count: 1 } as never)
      .mockResolvedValueOnce({ count: 1 } as never);

    const result = await processExpiredSubscriptions(now);

    expect(result.queuedPeriodsActivated).toBe(1);
    expect(result.subscriptionsExpired).toBe(0);
    expect(tx.subscriptionPeriod.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: "period-2", status: "QUEUED" },
      data: { status: "ACTIVE" },
    });
  });

  it("terminates a subscription when its final paid period expires and no queue remains", async () => {
    const now = new Date("2026-12-08T00:00:00.000Z");
    const active = {
      id: "period-1",
      businessId: "biz-1",
      subscriptionId: "sub-1",
      plan: "WEEKLY",
      status: "ACTIVE",
      startsAt: new Date("2026-12-01T00:00:00.000Z"),
      endsAt: now,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };
    tx.subscriptionPeriod.findMany
      .mockResolvedValueOnce([active] as never)
      .mockResolvedValueOnce([] as never);
    tx.subscriptionPeriod.updateMany.mockResolvedValue({ count: 1 } as never);
    tx.subscription.update.mockResolvedValue({
      id: "sub-1",
      status: "EXPIRED",
    } as never);

    const result = await processExpiredSubscriptions(now);

    expect(result.subscriptionsExpired).toBe(1);
    expect(result.queuedPeriodsActivated).toBe(0);
    expect(tx.subscription.update).toHaveBeenCalledWith({
      where: { id: "sub-1" },
      data: expect.objectContaining({ status: "EXPIRED" }),
    });
  });
});
