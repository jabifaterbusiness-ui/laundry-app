import type { Request, Response } from "express";
import { AppError } from "../../middleware/error-handler.js";
import {
  getStaffAccessPolicy,
  updateStaffAccessPolicy,
} from "./staff-access.service.js";
import { staffAccessPolicyUpdateSchema } from "./staff-access.validation.js";

function requireScope(req: Request) {
  if (!req.user?.businessId) {
    throw new AppError("This action requires an account scoped to a business", 403);
  }
  if (!req.branchId) {
    throw new AppError("Select an active branch to manage staff access windows", 400);
  }
  return { businessId: req.user.businessId, branchId: req.branchId };
}

export async function getPolicy(req: Request, res: Response) {
  const scope = requireScope(req);
  res.status(200).json(await getStaffAccessPolicy(scope.businessId, scope.branchId));
}

export async function updatePolicy(req: Request, res: Response) {
  const scope = requireScope(req);
  if (!req.user) throw new AppError("Authentication required", 401);
  const input = staffAccessPolicyUpdateSchema.parse(req.body);
  res.status(200).json(await updateStaffAccessPolicy(
    scope.businessId,
    scope.branchId,
    req.user.id,
    req.correlationId ?? null,
    input,
  ));
}

export async function getMyAccessStatus(_req: Request, res: Response) {
  res.status(200).json({ allowed: true });
}
