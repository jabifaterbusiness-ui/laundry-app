import { Router } from "express";
import { requireAuth, requireBusinessContext } from "../auth/auth.middleware.js";
import { requireBranchContext } from "../../middleware/branch-context.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { requirePermission } from "../../middleware/permissions.js";
import {
  getOperationalReportSchedule,
  updateOperationalReportSchedule,
  sendCustomOperationalReportController,
} from "./operational-report-delivery.controller.js";

export const operationalReportDeliveryRouter = Router();

operationalReportDeliveryRouter.use(requireAuth, requireBusinessContext);
operationalReportDeliveryRouter.get(
  "/config",
  requirePermission("reports.view"),
  asyncHandler(getOperationalReportSchedule),
);
operationalReportDeliveryRouter.put(
  "/config",
  requirePermission("reports.manage"),
  asyncHandler(updateOperationalReportSchedule),
);


operationalReportDeliveryRouter.post(
  "/send",
  requirePermission("reports.manage"),
  asyncHandler(requireBranchContext),
  asyncHandler(sendCustomOperationalReportController),
);
