import type { Request, Response } from "express";
import { AppError } from "../../middleware/error-handler.js";
import { operationalReportConfigSchema } from "./operational-report-delivery.validation.js";
import {
  getOperationalReportConfig,
  updateOperationalReportConfig,
} from "./operational-report-delivery.service.js";

function requireBusinessId(req: Request) {
  if (!req.user?.businessId) {
    throw new AppError("This action requires an account scoped to a business", 403);
  }
  return req.user.businessId;
}

export async function getOperationalReportSchedule(req: Request, res: Response) {
  res.status(200).json(await getOperationalReportConfig(requireBusinessId(req)));
}

export async function updateOperationalReportSchedule(req: Request, res: Response) {
  if (!req.user) throw new AppError("Authentication required", 401);
  const input = operationalReportConfigSchema.parse(req.body);
  res.status(200).json(await updateOperationalReportConfig(
    requireBusinessId(req),
    input,
    req.user.id,
    req.correlationId ?? null,
  ));
}
