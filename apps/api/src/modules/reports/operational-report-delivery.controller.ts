import type { Request, Response } from "express";
import { AppError } from "../../middleware/error-handler.js";
import { prisma } from "../../lib/prisma.js";
import { reportDateRangeSchema } from "./reports.validation.js";
import { normalizeReportDateRange } from "./report-date-range.js";
import { sendCustomOperationalReport } from "./operational-report-scheduler.service.js";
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


export async function sendCustomOperationalReportController(req: Request, res: Response) {
  if (!req.user) throw new AppError("Authentication required", 401);
  const businessId = requireBusinessId(req);
  if (!req.branchId) throw new AppError("A valid branch context is required", 400);
  const parsed = reportDateRangeSchema.parse(req.body);
  if (!parsed.from || !parsed.to || typeof req.body.from !== "string" || typeof req.body.to !== "string") {
    throw new AppError("Both from and to dates are required for a custom operational report", 422);
  }
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: { timezone: true },
  });
  const range = normalizeReportDateRange(
    { from: parsed.from, to: parsed.to },
    { from: req.body.from, to: req.body.to },
    business?.timezone ?? "Africa/Lagos",
  );
  if (!range.from || !range.to || range.from > range.to) {
    throw new AppError("The custom report date range is invalid", 422);
  }
  const result = await sendCustomOperationalReport({
    businessId,
    branchId: req.branchId,
    userId: req.user.id,
    actorUserId: req.user.id,
    from: range.from,
    to: new Date(range.to.getTime() + 1),
  });
  res.status(200).json(result);
}
