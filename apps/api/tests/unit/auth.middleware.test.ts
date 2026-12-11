import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/middleware/error-handler.js";

const {
  assertStaffAccessMock,
  assertStaffLoginAccessMock,
  requireSensitiveAuthorizationMock,
  userFindUniqueMock,
  refreshTokenFindFirstMock,
  refreshTokenUpdateManyMock,
} = vi.hoisted(() => ({
  assertStaffAccessMock: vi.fn(),
  assertStaffLoginAccessMock: vi.fn(),
  requireSensitiveAuthorizationMock: vi.fn(),
  userFindUniqueMock: vi.fn(),
  refreshTokenFindFirstMock: vi.fn(),
  refreshTokenUpdateManyMock: vi.fn(),
}));

vi.mock("../../src/modules/auth/staff-access.service.js", () => ({
  assertStaffAccess: assertStaffAccessMock,
  assertStaffLoginAccess: assertStaffLoginAccessMock,
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    user: { findUnique: userFindUniqueMock },
    refreshToken: { findFirst: refreshTokenFindFirstMock, updateMany: refreshTokenUpdateManyMock },
  },
}));

vi.mock("../../src/modules/auth/sensitive-authorization.service.js", () => ({
  requireSensitiveAuthorization: requireSensitiveAuthorizationMock,
}));

import {
  requireAuth,
  requireSensitiveAuthorization,
} from "../../src/modules/auth/auth.middleware.js";

function makeRequest(
  user: { id: string; businessId: string | null } | undefined,
  token?: string,
) {
  return {
    user,
    headers: token === undefined
      ? {}
      : { "x-sensitive-authorization": token },
  } as unknown as Request;
}

describe("requireSensitiveAuthorization middleware", () => {
  const next = vi.fn() as unknown as NextFunction;

  beforeEach(() => {
    vi.clearAllMocks();
    requireSensitiveAuthorizationMock.mockResolvedValue({});
  });

  it("rejects unauthenticated requests", async () => {
    const req = makeRequest(undefined, "sensitive-token");

    await expect(
      requireSensitiveAuthorization(req, {} as Response, next),
    ).rejects.toMatchObject({
      statusCode: 401,
      message: "Authentication is required",
    });

    expect(requireSensitiveAuthorizationMock).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects requests without a sensitive authorization token", async () => {
    const req = makeRequest({
      id: "user-1",
      businessId: "business-1",
    });

    await expect(
      requireSensitiveAuthorization(req, {} as Response, next),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Sensitive authorization is required",
    });

    expect(requireSensitiveAuthorizationMock).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a blank sensitive authorization token", async () => {
    const req = makeRequest(
      {
        id: "user-1",
        businessId: "business-1",
      },
      "   ",
    );

    await expect(
      requireSensitiveAuthorization(req, {} as Response, next),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Sensitive authorization is required",
    });

    expect(requireSensitiveAuthorizationMock).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("passes the authenticated user and business context to the validator", async () => {
    const req = makeRequest(
      {
        id: "user-1",
        businessId: "business-1",
      },
      "  sensitive-token  ",
    );

    await requireSensitiveAuthorization(req, {} as Response, next);

    expect(requireSensitiveAuthorizationMock).toHaveBeenCalledWith({
      token: "sensitive-token",
      userId: "user-1",
      businessId: "business-1",
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("allows a platform-scoped authenticated user to be validated with null business context", async () => {
    const req = makeRequest(
      {
        id: "user-1",
        businessId: null,
      },
      "sensitive-token",
    );

    await requireSensitiveAuthorization(req, {} as Response, next);

    expect(requireSensitiveAuthorizationMock).toHaveBeenCalledWith({
      token: "sensitive-token",
      userId: "user-1",
      businessId: null,
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("does not call next when the sensitive authorization validator rejects", async () => {
    requireSensitiveAuthorizationMock.mockRejectedValue(
      new Error("Sensitive authorization is missing or expired"),
    );

    const req = makeRequest(
      {
        id: "user-1",
        businessId: "business-1",
      },
      "expired-token",
    );

    await expect(
      requireSensitiveAuthorization(req, {} as Response, next),
    ).rejects.toThrow("Sensitive authorization is missing or expired");

    expect(next).not.toHaveBeenCalled();
  });
});


describe("requireAuth middleware account validity", () => {
  const next = vi.fn() as unknown as NextFunction;
  const token = jwt.sign(
    { sub: "user-1", sid: "session-1", email: "user@example.com", securityRole: "STAFF", businessId: "business-1" },
    process.env.JWT_ACCESS_SECRET as string,
    { expiresIn: "15m" },
  );

  beforeEach(() => {
    vi.clearAllMocks();
    userFindUniqueMock.mockResolvedValue({ isActive: true, deletedAt: null, businessId: "business-1", securityRole: "STAFF" });
    refreshTokenFindFirstMock.mockResolvedValue({ id: "refresh-session-1" });
    refreshTokenUpdateManyMock.mockResolvedValue({ count: 1 });
    assertStaffAccessMock.mockResolvedValue(undefined);
    assertStaffLoginAccessMock.mockResolvedValue(undefined);
  });

  it("accepts a valid access token only when its account is active", async () => {
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(userFindUniqueMock).toHaveBeenCalledWith({
      where: { id: "user-1" },
      select: { isActive: true, deletedAt: true, businessId: true, securityRole: true },
    });
    expect(refreshTokenFindFirstMock).toHaveBeenCalledWith({
      where: {
        sessionId: "session-1",
        userId: "user-1",
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      select: { id: true },
    });
    expect(req.user).toMatchObject({ id: "user-1", businessId: "business-1" });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("uses current database role and business scope instead of stale JWT claims", async () => {
    userFindUniqueMock.mockResolvedValue({
      isActive: true,
      deletedAt: null,
      businessId: "business-2",
      securityRole: "BUSINESS_OWNER",
    });
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(req.user).toMatchObject({
      id: "user-1",
      businessId: "business-2",
      securityRole: "BUSINESS_OWNER",
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("checks all assigned branch windows when a request has no selected branch", async () => {
    const req = {
      headers: { authorization: `Bearer ${token}` },
    } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(assertStaffLoginAccessMock).toHaveBeenCalledWith({
      businessId: "business-1",
      userId: "user-1",
    });
    expect(assertStaffAccessMock).not.toHaveBeenCalled();
    expect(refreshTokenUpdateManyMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith();
  });

  it("keeps the session active when another assigned branch remains accessible", async () => {
    const branchError = new AppError("Your access time has ended. Please contact management.", 403);
    assertStaffAccessMock.mockRejectedValue(branchError);
    assertStaffLoginAccessMock.mockResolvedValue(undefined);
    const req = {
      headers: { authorization: `Bearer ${token}`, "x-branch-id": "branch-1" },
    } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(assertStaffLoginAccessMock).toHaveBeenCalledWith({
      businessId: "business-1",
      userId: "user-1",
    });
    expect(refreshTokenUpdateManyMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(branchError);
  });

  it("revokes the session and returns a logout response when every branch is closed", async () => {
    const branchError = new AppError("Your access time has ended. Please contact management.", 403);
    assertStaffAccessMock.mockRejectedValue(branchError);
    assertStaffLoginAccessMock.mockRejectedValue(branchError);
    const req = {
      headers: { authorization: `Bearer ${token}`, "x-branch-id": "branch-1" },
    } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(refreshTokenUpdateManyMock).toHaveBeenCalledWith({
      where: { sessionId: "session-1", userId: "user-1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 401,
      message: branchError.message,
    }));
  });

  it("does not revoke a session when the access policy lookup fails", async () => {
    const databaseError = new Error("Database unavailable");
    assertStaffLoginAccessMock.mockRejectedValue(databaseError);
    const req = {
      headers: { authorization: `Bearer ${token}` },
    } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(refreshTokenUpdateManyMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(databaseError);
  });

  it("rejects a verified JWT without a subject before querying the account", async () => {
    const tokenWithoutSubject = jwt.sign(
      { email: "user@example.com", securityRole: "STAFF", businessId: "business-1" },
      process.env.JWT_ACCESS_SECRET as string,
      { expiresIn: "15m" },
    );
    const req = { headers: { authorization: `Bearer ${tokenWithoutSubject}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(userFindUniqueMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 401,
      message: "Invalid or expired access token",
    }));
  });

  it("rejects a verified access token without a session identifier", async () => {
    const tokenWithoutSession = jwt.sign(
      { sub: "user-1", email: "user@example.com", securityRole: "STAFF", businessId: "business-1" },
      process.env.JWT_ACCESS_SECRET as string,
      { expiresIn: "15m" },
    );
    const req = { headers: { authorization: `Bearer ${tokenWithoutSession}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(userFindUniqueMock).not.toHaveBeenCalled();
    expect(refreshTokenFindFirstMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 401,
      message: "Invalid or expired access token",
    }));
  });

  it("rejects an already-issued access token after its session is revoked or expired", async () => {
    refreshTokenFindFirstMock.mockResolvedValue(null);
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(refreshTokenFindFirstMock).toHaveBeenCalledWith({
      where: {
        sessionId: "session-1",
        userId: "user-1",
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      select: { id: true },
    });
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 401,
      message: "Invalid or expired access token",
    }));
  });

  it("rejects an already-issued access token after account deactivation", async () => {
    userFindUniqueMock.mockResolvedValue({ isActive: false, deletedAt: null });
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 401,
      message: "Invalid or expired access token",
    }));
  });

  it("rejects an already-issued access token after account deletion", async () => {
    userFindUniqueMock.mockResolvedValue({ isActive: true, deletedAt: new Date() });
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 401,
      message: "Invalid or expired access token",
    }));
  });

  it("rejects a token for an account that no longer exists", async () => {
    userFindUniqueMock.mockResolvedValue(null);
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 401,
      message: "Invalid or expired access token",
    }));
  });

  it("rejects missing and malformed bearer headers without querying the account", async () => {
    for (const authorization of [undefined, "Basic credentials", "Bearer"]) {
      const req = {
        headers: authorization === undefined ? {} : { authorization },
      } as unknown as Request;

      await requireAuth(req, {} as Response, next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({
        statusCode: 401,
        message: "Missing or malformed Authorization header",
      }));
    }

    expect(userFindUniqueMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(3);
  });

  it("rejects invalid and expired JWTs without querying the account", async () => {
    const expiredToken = jwt.sign(
      { sub: "user-1", email: "user@example.com", securityRole: "STAFF", businessId: "business-1" },
      process.env.JWT_ACCESS_SECRET as string,
      { expiresIn: -1 },
    );

    for (const candidate of ["not-a-jwt", expiredToken]) {
      const req = { headers: { authorization: `Bearer ${candidate}` } } as unknown as Request;
      await requireAuth(req, {} as Response, next);
    }

    expect(userFindUniqueMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(2);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 401,
      message: "Invalid or expired access token",
    }));
  });

  it("forwards account lookup failures instead of treating them as invalid credentials", async () => {
    const databaseError = new Error("database unavailable");
    userFindUniqueMock.mockRejectedValue(databaseError);
    const req = { headers: { authorization: `Bearer ${token}` } } as unknown as Request;

    await requireAuth(req, {} as Response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(databaseError);
  });

});
