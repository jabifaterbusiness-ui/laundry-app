import type { NextFunction, Request, Response } from "express";
import { AppError } from "./error-handler.js";
import { hasPermission } from "../modules/permissions/permissions.service.js";

export function requirePermission(permissionCode: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new AppError("Authentication required", 401));
      return;
    }

    void hasPermission(
      req.user.id,
      req.user.businessId,
      req.user.securityRole,
      permissionCode,
    )
      .then((allowed) => {
        if (!allowed) {
          next(new AppError("Insufficient permissions for this action", 403));
          return;
        }

        next();
      })
      .catch(next);
  };
}

/**
 * Allows access when the authenticated user has at least one of the
 * supplied permissions. The route's service layer must still enforce
 * operation-specific visibility and write permissions.
 */
export function requireAnyPermission(permissionCodes: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new AppError("Authentication required", 401));
      return;
    }

    if (permissionCodes.length === 0) {
      next(new AppError("No permissions were configured for this action", 403));
      return;
    }

    void Promise.all(
      permissionCodes.map((permissionCode) =>
        hasPermission(
          req.user!.id,
          req.user!.businessId,
          req.user!.securityRole,
          permissionCode,
        ),
      ),
    )
      .then((results) => {
        if (!results.some(Boolean)) {
          next(new AppError("Insufficient permissions for this action", 403));
          return;
        }

        next();
      })
      .catch(next);
  };
}
