import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    business: { findUnique: vi.fn() },
    staffAccessSchedule: { findMany: vi.fn() },
    staffAccessBlock: { findMany: vi.fn() },
    userBranch: { findMany: vi.fn() },
  },
}));

import { prisma } from "../../src/lib/prisma.js";
import { assertStaffAccess, assertStaffLoginAccess } from "../../src/modules/auth/staff-access.service.js";

const businessFindUnique = vi.mocked(prisma.business.findUnique);
const scheduleFindMany = vi.mocked(prisma.staffAccessSchedule.findMany);
const blockFindMany = vi.mocked(prisma.staffAccessBlock.findMany);
const branchFindMany = vi.mocked(prisma.userBranch.findMany);

const businessHours = {
  id: "schedule-business",
  branchId: null,
  userId: null,
  daysOfWeek: [1, 2, 3, 4, 5],
  startTime: "08:00",
  endTime: "20:00",
  isEnabled: true,
};
const branchLateHours = {
  ...businessHours,
  id: "schedule-branch",
  branchId: "branch-1",
  startTime: "08:00",
  endTime: "22:00",
};
const userLateHours = {
  ...businessHours,
  id: "schedule-user",
  userId: "user-1",
  startTime: "08:00",
  endTime: "21:00",
};

beforeEach(() => {
  vi.clearAllMocks();
  businessFindUnique.mockResolvedValue({ timezone: "Africa/Lagos" } as never);
  scheduleFindMany.mockResolvedValue([] as never);
  blockFindMany.mockResolvedValue([] as never);
  branchFindMany.mockResolvedValue([] as never);
});

describe("staff access enforcement", () => {
  it("enforces the business default when no more-specific policy exists", async () => {
    scheduleFindMany.mockResolvedValue([businessHours] as never);
    await expect(assertStaffAccess({
      businessId: "business-1",
      userId: "user-1",
      now: new Date("2026-12-14T20:00:00.000Z"),
    })).rejects.toMatchObject({ statusCode: 403, message: expect.stringContaining("contact management") });
  });

  it("allows a branch schedule to extend the business default for that branch", async () => {
    scheduleFindMany.mockResolvedValue([businessHours, branchLateHours] as never);
    await expect(assertStaffAccess({
      businessId: "business-1",
      userId: "user-1",
      branchId: "branch-1",
      now: new Date("2026-12-14T20:30:00.000Z"),
    })).resolves.toBeUndefined();
  });

  it("gives an individual schedule precedence over the branch schedule", async () => {
    scheduleFindMany.mockResolvedValue([businessHours, branchLateHours, userLateHours] as never);
    await expect(assertStaffAccess({
      businessId: "business-1",
      userId: "user-1",
      branchId: "branch-1",
      now: new Date("2026-12-14T21:30:00.000Z"),
    })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("blocks an active temporary suspension even inside normal working hours", async () => {
    scheduleFindMany.mockResolvedValue([businessHours] as never);
    blockFindMany.mockResolvedValue([{ id: "block-1", branchId: null, isAllowed: false }] as never);
    await expect(assertStaffAccess({
      businessId: "business-1",
      userId: "user-1",
      now: new Date("2026-12-14T10:00:00.000Z"),
    })).rejects.toMatchObject({ statusCode: 403, message: expect.stringContaining("temporarily suspended") });
  });

  it("honors a time-limited management grant outside the recurring schedule", async () => {
    scheduleFindMany.mockResolvedValue([businessHours] as never);
    blockFindMany.mockResolvedValue([{ id: "grant-1", branchId: null, isAllowed: true }] as never);
    await expect(assertStaffAccess({
      businessId: "business-1",
      userId: "user-1",
      now: new Date("2026-12-14T22:00:00.000Z"),
    })).resolves.toBeUndefined();
  });

  it("allows login when at least one assigned branch is currently accessible", async () => {
    branchFindMany.mockResolvedValue([{ branchId: "branch-1" }, { branchId: "branch-2" }] as never);
    scheduleFindMany
      .mockResolvedValueOnce([businessHours, { ...branchLateHours, branchId: "branch-1", endTime: "20:00" }] as never)
      .mockResolvedValueOnce([businessHours, { ...branchLateHours, branchId: "branch-2", endTime: "22:00" }] as never);
    await expect(assertStaffLoginAccess({
      businessId: "business-1",
      userId: "user-1",
      now: new Date("2026-12-14T20:30:00.000Z"),
    })).resolves.toBeUndefined();
  });
});
