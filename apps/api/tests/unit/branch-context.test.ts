import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { staffAccessDecisionMock, revokeSensitiveAuthorizationsMock, revokeSessionMock } = vi.hoisted(() => ({
  staffAccessDecisionMock: vi.fn(),
  revokeSensitiveAuthorizationsMock: vi.fn(),
  revokeSessionMock: vi.fn(),
}));

vi.mock("../../src/modules/staff-access/staff-access.service.js", () => ({
  evaluateStaffAccessDecision: staffAccessDecisionMock,
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    userBranch: {
      findUnique: vi.fn(),
    },
    refreshToken: {
      updateMany: revokeSessionMock,
    },
  },
}));

vi.mock("../../src/modules/auth/sensitive-authorization.service.js", () => ({
  revokeSensitiveAuthorizations: revokeSensitiveAuthorizationsMock,
}));

import { prisma } from "../../src/lib/prisma.js";
import { requireBranchContext } from "../../src/middleware/branch-context.js";
import { AppError } from "../../src/middleware/error-handler.js";

const findUnique = vi.mocked(prisma.userBranch.findUnique);

function makeReq(overrides: Partial<Request> = {}): Request {
  return {
    headers: {},
    user: { id: "user-1", email: "a@example.com", role: "STAFF", businessId: "biz-1", sessionId: "session-1" },
    ...overrides,
  } as unknown as Request;
}

const res = {} as Response;
const next = vi.fn();

async function invokeBranchContext(req: Request): Promise<unknown> {
  requireBranchContext(req, res, next);
  await vi.waitFor(() => expect(next).toHaveBeenCalled());
  return next.mock.calls[0]?.[0];
}

beforeEach(() => {
  vi.clearAllMocks();
  staffAccessDecisionMock.mockReturnValue({ allowed: true });
});

describe("requireBranchContext", () => {
  it("sets req.branchId for an authorized active branch", async () => {
    findUnique.mockResolvedValue({
      id: "ub-1",
      userId: "user-1",
      branchId: "branch-1",
      createdAt: new Date(),
      user: { staffAccessBlockedUntil: null, securityRole: "STAFF" },
      branch: {
        id: "branch-1", businessId: "biz-1", name: "Main", address: null, isActive: true,
        createdAt: new Date(), updatedAt: new Date(), staffAccessWindowEnabled: null,
        staffAccessStartTime: null, staffAccessEndTime: null,
        business: { timezone: "Africa/Lagos", staffAccessWindowEnabled: false, staffAccessStartTime: "08:00", staffAccessEndTime: "20:00" },
      },
    } as never);

    const req = makeReq({ headers: { "x-branch-id": "branch-1" } });
    await invokeBranchContext(req);

    expect(req.branchId).toBe("branch-1");
    expect(next).toHaveBeenCalledOnce();
  });

  it("denies a branch when its configured staff access window is closed", async () => {
    findUnique.mockResolvedValue({
      id: "ub-1",
      userId: "user-1",
      branchId: "branch-1",
      createdAt: new Date(),
      user: { staffAccessBlockedUntil: null, securityRole: "STAFF" },
      branch: {
        id: "branch-1", businessId: "biz-1", name: "Main", address: null, isActive: true,
        createdAt: new Date(), updatedAt: new Date(), staffAccessWindowEnabled: null,
        staffAccessStartTime: null, staffAccessEndTime: null,
        business: { timezone: "Africa/Lagos", staffAccessWindowEnabled: false, staffAccessStartTime: "08:00", staffAccessEndTime: "20:00" },
      },
    } as never);
    staffAccessDecisionMock.mockReturnValue({
      allowed: false,
      message: "Staff access is available between 08:00 and 20:00. Contact management.",
    });

    const req = makeReq({ headers: { "x-branch-id": "branch-1" } });
    const error = await invokeBranchContext(req);
    expect(error).toMatchObject({
      statusCode: 401,
      message: "Staff access is available between 08:00 and 20:00. Contact management.",
    });
    expect(revokeSessionMock).toHaveBeenCalledWith({
      where: { sessionId: "session-1", userId: "user-1", revokedAt: null },
      data: expect.objectContaining({ revokedAt: expect.any(Date) }),
    });
    expect(revokeSensitiveAuthorizationsMock).toHaveBeenCalledWith("user-1");
    expect(req.branchId).toBeUndefined();
  });

  it("denies access to an inactive branch even when the user remains a member", async () => {
    findUnique.mockResolvedValue({
      id: "ub-1",
      userId: "user-1",
      branchId: "branch-1",
      createdAt: new Date(),
      user: { staffAccessBlockedUntil: null, securityRole: "STAFF" },
      branch: {
        id: "branch-1", businessId: "biz-1", name: "Closed", address: null, isActive: false,
        createdAt: new Date(), updatedAt: new Date(), staffAccessWindowEnabled: null,
        staffAccessStartTime: null, staffAccessEndTime: null,
        business: { timezone: "Africa/Lagos", staffAccessWindowEnabled: false, staffAccessStartTime: "08:00", staffAccessEndTime: "20:00" },
      },
    } as never);

    const req = makeReq({ headers: { "x-branch-id": "branch-1" } });

    const error = await invokeBranchContext(req);
    expect(error).toMatchObject({
      statusCode: 403,
      message: "You do not have access to this branch",
    });
    expect(req.branchId).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
  });

  it("denies unauthorized branch access (no membership row)", async () => {
    findUnique.mockResolvedValue(null);

    const req = makeReq({ headers: { "x-branch-id": "branch-2" } });

    expect(await invokeBranchContext(req)).toBeInstanceOf(AppError);
    expect(req.branchId).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
  });

  it("denies cross-business branch access even with a membership row", async () => {
    findUnique.mockResolvedValue({
      id: "ub-1",
      userId: "user-1",
      branchId: "branch-3",
      createdAt: new Date(),
      branch: { id: "branch-3", businessId: "other-biz", name: "Other", address: null, isActive: true, createdAt: new Date(), updatedAt: new Date() },
    } as never);

    const req = makeReq({ headers: { "x-branch-id": "branch-3" } });

    expect(await invokeBranchContext(req)).toBeInstanceOf(AppError);
    expect(next).toHaveBeenCalledOnce();
  });

  it("rejects when the caller has no business context at all", async () => {
    const req = makeReq({
      user: {
        id: "user-1",
        email: "a@example.com",
        role: "STAFF",
        securityRole: "STAFF",
        businessId: null,
      },
      headers: { "x-branch-id": "branch-1" },
    });

    expect(await invokeBranchContext(req)).toBeInstanceOf(AppError);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("rejects when no X-Branch-Id header is sent", async () => {
    const req = makeReq({ headers: {} });

    expect(await invokeBranchContext(req)).toBeInstanceOf(AppError);
    expect(findUnique).not.toHaveBeenCalled();
  });
});
