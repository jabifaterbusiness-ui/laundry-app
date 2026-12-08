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
  it("expires only active subscriptions whose end time has passed", async () => {
    const now = new Date("2026-12-04T12:00:00.000Z");
    mocks.updateMany.mockResolvedValue({ count: 3 });

    await expect(processExpiredSubscriptions(now)).resolves.toEqual({
      subscriptionsExpired: 3,
    });

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: {
        status: "ACTIVE",
        endsAt: { lte: now },
      },
      data: { status: "EXPIRED" },
    });
  });

  it("reports zero when no subscriptions are overdue", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      processExpiredSubscriptions(new Date("2026-12-04T12:00:00.000Z")),
    ).resolves.toEqual({ subscriptionsExpired: 0 });

    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
  });

  it("propagates database errors for the scheduler wrapper to log", async () => {
    mocks.updateMany.mockRejectedValue(new Error("Database unavailable"));

    await expect(processExpiredSubscriptions()).rejects.toThrow(
      "Database unavailable",
    );
  });
});
