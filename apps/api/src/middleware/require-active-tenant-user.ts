import type { NextFunction, Request, Response } from "express";
import { prisma } from "../lib/prisma.js";
import { AppError } from "./error-handler.js";

/** Rechecks account status for order and sync actions using an existing JWT. */
export async function requireActiveTenantUser(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  if (!req.user?.businessId) {
    throw new AppError("Authentication required", 401);
  }

  const user = await prisma.user.findFirst({
    where: {
      id: req.user.id,
      businessId: req.user.businessId,
      isActive: true,
      deletedAt: null,
    },
    select: { id: true },
  });

  if (!user) {
    throw new AppError("This account is no longer active", 403);
  }

  const business = await prisma.business.findFirst({
    where: { id: req.user.businessId, isActive: true },
    select: { id: true },
  });

  if (!business) {
    throw new AppError("This business is currently suspended", 403);
  }

  next();
}
