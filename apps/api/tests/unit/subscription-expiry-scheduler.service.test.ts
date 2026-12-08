import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateMany: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    subscription: {
      updateMany: mocks.updateMany,
    },
  },
}));

vi.mock("../../src/lib/logger.js", () => ({
  logger: {
    info: mocks.info,
    error: mocks.error,
  },
}));

import {
  processExpiredSubscriptions,
} from "../../src/modules/subscriptions/subscription-expiry-scheduler.service.js";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("subscription expiry scheduler", () => {
  it("expires overdue active subscriptions that are not set to cancel at period end", async () => {
    const now = new Date("2026-12-04T12:00:00.000Z");
    mocks.updateMany
      .mockResolvedValueOnce({ count: 3 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(processExpiredSubscriptions(now)).resolves.toEqual({
      subscriptionsExpired: 3,
      subscriptionsCancelled: 0,
    });

    expect(mocks.updateMany).toHaveBeenNthCalledWith(1, {
      where: {
        status: "ACTIVE",
        endsAt: { lte: now },
        cancelAtPeriodEnd: false,
      },
      data: { status: "EXPIRED" },
    });
    expect(mocks.updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        status: "ACTIVE",
        endsAt: { lte: now },
        cancelAtPeriodEnd: true,
      },
      data: { status: "CANCELLED", cancelledAt: now },
    });
  });

  it("marks subscriptions cancelled when their paid period ends after cancellation was requested", async () => {
    const now = new Date("2026-12-04T12:00:00.000Z");
    mocks.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 2 });

    await expect(processExpiredSubscriptions(now)).resolves.toEqual({
      subscriptionsExpired: 0,
      subscriptionsCancelled: 2,
    });
    expect(mocks.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({ cancelAtPeriodEnd: true }),
      data: { status: "CANCELLED", cancelledAt: now },
    }));
  });

  it("reports zero when no subscriptions are overdue", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      processExpiredSubscriptions(new Date("2026-12-04T12:00:00.000Z")),
    ).resolves.toEqual({
      subscriptionsExpired: 0,
      subscriptionsCancelled: 0,
    });

    expect(mocks.updateMany).toHaveBeenCalledTimes(2);
  });

  it("propagates database errors for the scheduler wrapper to log", async () => {
    mocks.updateMany.mockRejectedValue(new Error("Database unavailable"));

    await expect(processExpiredSubscriptions()).rejects.toThrow(
      "Database unavailable",
    );
  });
});
