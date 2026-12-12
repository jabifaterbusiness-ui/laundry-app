import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
  subscription: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  subscriptionPeriod: {
    findMany: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    findUnique: vi.fn(),
  },
}));

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  businessInboxMessage: { updateMany: vi.fn() },
  subscription: { findUnique: vi.fn() },
}));

vi.mock("../../src/lib/prisma.js", () => ({ prisma: prismaMock }));

import { prisma } from "../../src/lib/prisma.js";
import {
  createOrRenewSubscription,
  getSubscriptionStatus,
  requireActiveSubscription,
} from "../../src/modules/subscriptions/subscriptions.service.js";

const subscriptionFindUnique = vi.mocked(tx.subscription.findUnique);
const subscriptionLookup = vi.mocked(prisma.subscription.findUnique);
const subscriptionUpdate = vi.mocked(tx.subscription.update);
const periodFindMany = vi.mocked(tx.subscriptionPeriod.findMany);
const periodCreate = vi.mocked(tx.subscriptionPeriod.create);
const periodUpdateMany = vi.mocked(tx.subscriptionPeriod.updateMany);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) =>
    callback(tx as never),
  );
  subscriptionFindUnique.mockResolvedValue(null);
  subscriptionLookup.mockResolvedValue(null);
  subscriptionUpdate.mockImplementation(async ({ data }: any) => ({
    id: "sub-1",
    businessId: "biz-1",
    plan: data.plan ?? "WEEKLY",
    status: data.status ?? "ACTIVE",
    startsAt: data.startsAt ?? new Date("2026-12-01T00:00:00.000Z"),
    endsAt: data.endsAt ?? new Date("2026-12-08T00:00:00.000Z"),
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    cancellationReason: null,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    currentPeriodEndsAt: data.currentPeriodEndsAt ?? null,
  }) as never);
  periodFindMany.mockResolvedValue([] as never);
  periodCreate.mockResolvedValue({ id: "period-new" } as never);
  periodUpdateMany.mockResolvedValue({ count: 0 } as never);
});

describe("subscription entitlement queue", () => {
  it("calculates subscription status at the exact expiry boundary", () => {
    const end = new Date("2026-12-08T00:00:00.000Z");
    expect(getSubscriptionStatus(end, "ACTIVE", end)).toBe("EXPIRED");
    expect(getSubscriptionStatus(end, "ACTIVE", new Date(end.getTime() - 1))).toBe("ACTIVE");
  });

  it("queues a paid renewal after the active period without moving its start or cutting off access", async () => {
    const now = new Date("2026-12-05T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const activeStart = new Date("2026-12-01T00:00:00.000Z");
    const activeEnd = new Date("2026-12-08T00:00:00.000Z");
    const existing = {
      id: "sub-1",
      businessId: "biz-1",
      plan: "WEEKLY",
      status: "ACTIVE",
      startsAt: activeStart,
      endsAt: activeEnd,
      currentPeriodEndsAt: activeEnd,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: activeStart,
      updatedAt: activeStart,
    };
    const activePeriod = {
      id: "period-active",
      businessId: "biz-1",
      subscriptionId: "sub-1",
      plan: "WEEKLY",
      status: "ACTIVE",
      startsAt: activeStart,
      endsAt: activeEnd,
      createdAt: activeStart,
      updatedAt: activeStart,
    };

    subscriptionFindUnique.mockResolvedValue(existing as never);
    periodFindMany.mockResolvedValue([activePeriod] as never);
    subscriptionUpdate.mockResolvedValue({
      ...existing,
      endsAt: new Date("2026-12-15T00:00:00.000Z"),
    } as never);

    const result = await createOrRenewSubscription("biz-1", { plan: "WEEKLY" });

    expect(result.startsAt).toEqual(activeStart);
    expect(result.endsAt).toEqual(new Date("2026-12-15T00:00:00.000Z"));
    expect(subscriptionUpdate).toHaveBeenCalledWith({
      where: { id: "sub-1" },
      data: expect.objectContaining({
        startsAt: activeStart,
        plan: "WEEKLY",
        endsAt: new Date("2026-12-15T00:00:00.000Z"),
        status: "ACTIVE",
      }),
    });
    expect(periodCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        plan: "WEEKLY",
        status: "QUEUED",
        startsAt: activeEnd,
        endsAt: new Date("2026-12-15T00:00:00.000Z"),
      }),
    });
    vi.useRealTimers();
  });

  it("activates the next queued period exactly when the active period expires and retains later queued days", async () => {
    const now = new Date("2026-12-08T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const firstStart = new Date("2026-12-01T00:00:00.000Z");
    const firstEnd = new Date("2026-12-08T00:00:00.000Z");
    const secondEnd = new Date("2026-12-15T00:00:00.000Z");
    const thirdEnd = new Date("2026-12-22T00:00:00.000Z");
    const fourthEnd = new Date("2026-12-29T00:00:00.000Z");
    const existing = {
      id: "sub-1",
      businessId: "biz-1",
      plan: "WEEKLY",
      status: "ACTIVE",
      startsAt: firstStart,
      endsAt: fourthEnd,
      currentPeriodEndsAt: firstEnd,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: firstStart,
      updatedAt: firstStart,
    };
    const first = {
      id: "period-1", businessId: "biz-1", subscriptionId: "sub-1",
      plan: "WEEKLY", status: "ACTIVE", startsAt: firstStart, endsAt: firstEnd,
      createdAt: firstStart, updatedAt: firstStart,
    };
    const second = {
      id: "period-2", businessId: "biz-1", subscriptionId: "sub-1",
      plan: "WEEKLY", status: "QUEUED", startsAt: firstEnd, endsAt: secondEnd,
      createdAt: firstStart, updatedAt: firstStart,
    };
    const third = {
      id: "period-3", businessId: "biz-1", subscriptionId: "sub-1",
      plan: "WEEKLY", status: "QUEUED", startsAt: secondEnd, endsAt: thirdEnd,
      createdAt: firstStart, updatedAt: firstStart,
    };
    const fourth = {
      id: "period-4", businessId: "biz-1", subscriptionId: "sub-1",
      plan: "WEEKLY", status: "QUEUED", startsAt: thirdEnd, endsAt: fourthEnd,
      createdAt: firstStart, updatedAt: firstStart,
    };

    subscriptionFindUnique.mockResolvedValue(existing as never);
    subscriptionLookup.mockResolvedValue(existing as never);
    periodFindMany
      .mockResolvedValueOnce([first, second, third, fourth] as never)
      .mockResolvedValueOnce([second, third, fourth] as never);
    periodUpdateMany
      .mockResolvedValueOnce({ count: 1 } as never)
      .mockResolvedValueOnce({ count: 1 } as never);
    subscriptionUpdate.mockResolvedValue({
      ...existing,
      plan: "WEEKLY",
      startsAt: firstEnd,
      endsAt: fourthEnd,
      currentPeriodEndsAt: secondEnd,
    } as never);

    const result = await requireActiveSubscription("biz-1");

    expect(result.startsAt).toEqual(firstEnd);
    expect(result.currentPeriodEndsAt).toEqual(secondEnd);
    expect(result.endsAt).toEqual(fourthEnd);
    expect(result.queuedPeriods).toHaveLength(2);
    expect(result.queuedPeriods.map((period) => period.id)).toEqual(["period-3", "period-4"]);
    vi.useRealTimers();
    expect(periodUpdateMany).toHaveBeenNthCalledWith(1, {
      where: {
        id: { in: ["period-1"] },
        status: { in: ["ACTIVE", "QUEUED"] },
      },
      data: { status: "EXPIRED" },
    });
    expect(periodUpdateMany).toHaveBeenNthCalledWith(2, {
      where: { id: "period-2", status: "QUEUED" },
      data: { status: "ACTIVE" },
    });
  });

  it("rejects access when the first queued subscription has not started yet", async () => {
    const now = new Date("2026-12-05T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const start = new Date("2026-12-08T00:00:00.000Z");
    const end = new Date("2026-12-15T00:00:00.000Z");
    const scheduled = {
      id: "sub-1", businessId: "biz-1", plan: "WEEKLY", status: "ACTIVE",
      startsAt: start, endsAt: end, currentPeriodEndsAt: null, cancelAtPeriodEnd: false,
      cancelledAt: null, cancellationReason: null, createdAt: start, updatedAt: start,
    };
    const queued = {
      id: "period-1", businessId: "biz-1", subscriptionId: "sub-1",
      plan: "WEEKLY", status: "QUEUED", startsAt: start, endsAt: end,
      createdAt: start, updatedAt: start,
    };
    subscriptionFindUnique.mockResolvedValue(scheduled as never);
    subscriptionLookup.mockResolvedValue(scheduled as never);
    periodFindMany.mockResolvedValue([queued] as never);

    await expect(requireActiveSubscription("biz-1")).rejects.toMatchObject({
      statusCode: 402,
      message: "Business subscription has not started yet. Please try again on or after its start date.",
    });
    vi.useRealTimers();
  });

  it("terminates access when the active period expires and no queued period remains", async () => {
    const now = new Date("2026-12-08T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const start = new Date("2026-12-01T00:00:00.000Z");
    const end = new Date("2026-12-08T00:00:00.000Z");
    const existing = {
      id: "sub-1", businessId: "biz-1", plan: "WEEKLY", status: "ACTIVE",
      startsAt: start, endsAt: end, currentPeriodEndsAt: end, cancelAtPeriodEnd: false,
      cancelledAt: null, cancellationReason: null, createdAt: start, updatedAt: start,
    };
    const active = {
      id: "period-1", businessId: "biz-1", subscriptionId: "sub-1",
      plan: "WEEKLY", status: "ACTIVE", startsAt: start, endsAt: end,
      createdAt: start, updatedAt: start,
    };
    subscriptionFindUnique.mockResolvedValue(existing as never);
    subscriptionLookup.mockResolvedValue(existing as never);
    periodFindMany
      .mockResolvedValueOnce([active] as never)
      .mockResolvedValueOnce([] as never);
    periodUpdateMany.mockResolvedValue({ count: 1 } as never);
    subscriptionUpdate.mockResolvedValue({ ...existing, status: "EXPIRED" } as never);

    await expect(requireActiveSubscription("biz-1")).rejects.toMatchObject({
      statusCode: 402,
    });
    expect(subscriptionUpdate).toHaveBeenCalledWith({
      where: { id: "sub-1" },
      data: expect.objectContaining({ status: "EXPIRED" }),
    });
    vi.useRealTimers();
  });
});
