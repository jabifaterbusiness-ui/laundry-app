import { beforeEach, describe, expect, it, vi } from "vitest";

const { businessFindUnique, userFindFirst, branchFindFirst, userBranchFindUnique } = vi.hoisted(() => ({
  businessFindUnique: vi.fn(),
  userFindFirst: vi.fn(),
  branchFindFirst: vi.fn(),
  userBranchFindUnique: vi.fn(),
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    business: { findUnique: businessFindUnique },
    user: { findFirst: userFindFirst },
    branch: { findFirst: branchFindFirst },
    userBranch: { findUnique: userBranchFindUnique },
  },
}));

import { getStaffAccessDecision } from "../../src/modules/staff-access/staff-access.service.js";

describe("staff access window policy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    businessFindUnique.mockResolvedValue({
      id: "business-1",
      timezone: "Africa/Lagos",
      staffAccessWindowEnabled: true,
      staffAccessStartTime: "08:00",
      staffAccessEndTime: "20:00",
    });
    userFindFirst.mockResolvedValue({
      staffAccessWindowEnabled: null,
      staffAccessStartTime: null,
      staffAccessEndTime: null,
      staffAccessBlockedUntil: null,
    });
    branchFindFirst.mockResolvedValue(null);
    userBranchFindUnique.mockResolvedValue(null);
  });

  it("allows staff inside the business access window in the business timezone", async () => {
    const result = await getStaffAccessDecision({
      userId: "user-1",
      businessId: "business-1",
      branchId: "branch-1",
      now: new Date("2026-12-11T18:30:00.000Z"),
    });

    expect(result).toEqual({ allowed: true });
  });

  it("blocks staff at the configured logout boundary", async () => {
    const result = await getStaffAccessDecision({
      userId: "user-1",
      businessId: "business-1",
      branchId: "branch-1",
      now: new Date("2026-12-11T19:00:00.000Z"),
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.message).toContain("08:00 and 20:00");
  });

  it("supports an overnight business window and closes access at the next-morning boundary", async () => {
    businessFindUnique.mockResolvedValue({
      id: "business-1",
      timezone: "Africa/Lagos",
      staffAccessWindowEnabled: true,
      staffAccessStartTime: "20:00",
      staffAccessEndTime: "08:00",
    });

    const evening = await getStaffAccessDecision({
      userId: "user-1", businessId: "business-1", branchId: "branch-1",
      now: new Date("2026-12-11T19:30:00.000Z"),
    });
    const beforeResume = await getStaffAccessDecision({
      userId: "user-1", businessId: "business-1", branchId: "branch-1",
      now: new Date("2026-12-12T06:59:00.000Z"),
    });
    const atResume = await getStaffAccessDecision({
      userId: "user-1", businessId: "business-1", branchId: "branch-1",
      now: new Date("2026-12-12T07:00:00.000Z"),
    });

    expect(evening).toEqual({ allowed: true });
    expect(beforeResume).toEqual({ allowed: true });
    expect(atResume.allowed).toBe(false);
  });

  it("uses a branch-specific window in preference to the business default", async () => {
    branchFindFirst.mockResolvedValue({
      staffAccessWindowEnabled: true,
      staffAccessStartTime: "08:00",
      staffAccessEndTime: "22:00",
    });

    const result = await getStaffAccessDecision({
      userId: "user-1",
      businessId: "business-1",
      branchId: "branch-1",
      now: new Date("2026-12-11T20:00:00.000Z"),
    });

    expect(result).toEqual({ allowed: true });
  });

  it("uses a staff-specific window in preference to the branch window", async () => {
    branchFindFirst.mockResolvedValue({
      staffAccessWindowEnabled: true,
      staffAccessStartTime: "08:00",
      staffAccessEndTime: "22:00",
    });
    userBranchFindUnique.mockResolvedValue({
      staffAccessWindowEnabled: true,
      staffAccessStartTime: "08:00",
      staffAccessEndTime: "21:00",
    });

    const result = await getStaffAccessDecision({
      userId: "user-1",
      businessId: "business-1",
      branchId: "branch-1",
      now: new Date("2026-12-11T20:30:00.000Z"),
    });

    expect(result.allowed).toBe(false);
  });

  it("blocks a staff member until a management-set future release time", async () => {
    userFindFirst.mockResolvedValue({
      staffAccessWindowEnabled: true,
      staffAccessStartTime: "08:00",
      staffAccessEndTime: "21:00",
      staffAccessBlockedUntil: new Date("2026-12-14T07:00:00.000Z"),
    });

    const result = await getStaffAccessDecision({
      userId: "user-1",
      businessId: "business-1",
      now: new Date("2026-12-13T12:00:00.000Z"),
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.message).toContain("Contact management");
  });

  it("does not lock business owners out of their own business", async () => {
    userFindFirst.mockResolvedValue({
      securityRole: "BUSINESS_OWNER",
      staffAccessBlockedUntil: new Date("2026-12-15T08:00:00.000Z"),
    });

    const result = await getStaffAccessDecision({
      userId: "owner-1",
      businessId: "business-1",
      now: new Date("2026-12-11T22:00:00.000Z"),
    });

    expect(result).toEqual({ allowed: true });
  });

  it("allows a branch override to remove the business-wide restriction", async () => {
    branchFindFirst.mockResolvedValue({
      staffAccessWindowEnabled: false,
      staffAccessStartTime: null,
      staffAccessEndTime: null,
    });

    const result = await getStaffAccessDecision({
      userId: "user-1",
      businessId: "business-1",
      branchId: "branch-1",
      now: new Date("2026-12-11T22:00:00.000Z"),
    });

    expect(result).toEqual({ allowed: true });
  });

  it("allows access after the temporary block expires when inside the daily window", async () => {
    userFindFirst.mockResolvedValue({
      staffAccessWindowEnabled: true,
      staffAccessStartTime: "08:00",
      staffAccessEndTime: "21:00",
      staffAccessBlockedUntil: new Date("2026-12-14T07:00:00.000Z"),
    });

    const result = await getStaffAccessDecision({
      userId: "user-1",
      businessId: "business-1",
      branchId: "branch-1",
      now: new Date("2026-12-14T08:00:00.000Z"),
    });

    expect(result).toEqual({ allowed: true });
  });
});
