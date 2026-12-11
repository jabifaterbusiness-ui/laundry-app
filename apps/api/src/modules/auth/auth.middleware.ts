import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../../config/index.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import { requireSensitiveAuthorization as requireSensitiveAuthorizationToken } from "./sensitive-authorization.service.js";
import type { Role } from "@prisma/client";
import { assertStaffAccess, assertStaffLoginAccess } from "./staff-access.service.js";

interface AccessTokenPayload {
  sub: string;
  sid: string;
  email: string;
  username?: string | null;
  securityRole: Role;
  businessId: string | null;
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;

  if (!header?.startsWith("Bearer ")) {
    return next(new AppError("Missing or malformed Authorization header", 401));
  }

  const token = header.slice("Bearer ".length);
  let payload: AccessTokenPayload;

  try {
    payload = jwt.verify(token, config.auth.accessTokenSecret) as AccessTokenPayload;
  } catch {
    return next(new AppError("Invalid or expired access token", 401));
  }

  if (
    typeof payload.sub !== "string" ||
    !payload.sub.trim() ||
    typeof payload.sid !== "string" ||
    !payload.sid.trim()
  ) {
    return next(new AppError("Invalid or expired access token", 401));
  }

  let account: { isActive: boolean; deletedAt: Date | null; businessId: string | null; securityRole: Role } | null;

  try {
    account = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { isActive: true, deletedAt: true, businessId: true, securityRole: true },
    });
  } catch (error) {
    return next(error);
  }

  if (!account || !account.isActive || account.deletedAt) {
    return next(new AppError("Invalid or expired access token", 401));
  }

  let activeSession: { id: string } | null;
  try {
    activeSession = await prisma.refreshToken.findFirst({
      where: {
        sessionId: payload.sid,
        userId: payload.sub,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
  } catch (error) {
    return next(error);
  }

  if (!activeSession) {
    return next(new AppError("Invalid or expired access token", 401));
  }

  if (account.businessId && account.securityRole !== "BUSINESS_OWNER") {
    const requestedBranchId = req.headers["x-branch-id"];
    const hasSelectedBranch = typeof requestedBranchId === "string" && requestedBranchId.length > 0;
    try {
      if (hasSelectedBranch) {
        await assertStaffAccess({
          businessId: account.businessId,
          userId: payload.sub,
          branchId: requestedBranchId,
        });
      } else {
        await assertStaffLoginAccess({ businessId: account.businessId, userId: payload.sub });
      }
    } catch (error) {
      // A branch-only cutoff should not sign the user out if another
      // assigned branch is still open. If every branch is closed, this is a
      // scheduled logout and the active refresh-token session is revoked now.
      if (hasSelectedBranch) {
        if (!(error instanceof AppError) || error.statusCode !== 403) return next(error);
        try {
          await assertStaffLoginAccess({ businessId: account.businessId, userId: payload.sub });
          return next(error);
        } catch (sessionError) {
          if (!(sessionError instanceof AppError) || sessionError.statusCode !== 403) {
            return next(sessionError);
          }
        }
      } else if (!(error instanceof AppError) || error.statusCode !== 403) {
        return next(error);
      }
      try {
        await prisma.refreshToken.updateMany({
          where: { sessionId: payload.sid, userId: payload.sub, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      } catch (revokeError) {
        return next(revokeError);
      }
      if (error instanceof AppError && error.statusCode === 403) {
        return next(new AppError(error.message, 401));
      }
      return next(error);
    }
  }

  // No branchId here by design - see AccessTokenPayload / auth.service.ts.
  req.user = {
    id: payload.sub,
    email: payload.email,
    role: "",
    // Authorization scope and role are read from the current account record,
    // not stale JWT claims, so role/business changes take effect immediately.
    securityRole: account.securityRole ?? payload.securityRole,
    // A real database row returns this selected field even when it is null
    // for a platform account. Retain the signed claim only if the property
    // is absent from a partial account projection.
    businessId: account.businessId === undefined ? payload.businessId : account.businessId,
  };
  return next();
}

/**
 * Guards routes that require the caller to be scoped to a business
 * (i.e. NOT a platform-level admin operating tenant-free). Must run
 * after requireAuth. This is the enforcement point for tenant isolation
 * at the request layer - business-domain modules should rely on
 * req.user.businessId (never a client-supplied businessId) when scoping
 * queries. See src/lib/tenant-scope.ts.
 */
export async function requirePlatformBusinessContext(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) {
    return next(new AppError("Authentication required", 401));
  }
  if (req.user.securityRole !== "PLATFORM_ADMIN") {
    return requireBusinessContext(req, _res, next);
  }

  const businessId = req.header("x-platform-business-id");
  if (!businessId || !businessId.trim()) {
    return next(new AppError("Select a business to manage its branches", 403));
  }

  try {
    const business = await prisma.business.findUnique({
      where: { id: businessId.trim() },
      select: { id: true },
    });
    if (!business) {
      return next(new AppError("Business not found", 404));
    }
    // This is request-local scope only. Platform Admin's database account remains tenant-neutral.
    req.user.businessId = business.id;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireBusinessContext(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) {
    throw new AppError("Authentication required", 401);
  }

  if (!req.user.businessId) {
    throw new AppError("This action requires an account scoped to a business", 403);
  }

  next();
}


/**
 * Requires a recently password-reauthorized sensitive authorization.
 * Must run after requireAuth and, for business-scoped operations,
 * after requireBusinessContext.
 */
export async function requireSensitiveAuthorization(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  if (!req.user?.id) {
    throw new AppError("Authentication is required", 401);
  }

  const token = req.headers["x-sensitive-authorization"];

  if (typeof token !== "string" || !token.trim()) {
    throw new AppError("Sensitive authorization is required", 403);
  }

  await requireSensitiveAuthorizationToken({
    token: token.trim(),
    userId: req.user.id,
    businessId: req.user.businessId,
  });

  next();
}
