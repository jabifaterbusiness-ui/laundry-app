import { Router } from "express";
import { requireBranchContext } from "../../middleware/branch-context.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { requirePermission } from "../../middleware/permissions.js";
import { getMyAccessStatus, getPolicy, updatePolicy } from "./staff-access.controller.js";

export const staffAccessRouter = Router();

staffAccessRouter.use(requireBranchContext);

staffAccessRouter.get(
  "/me",
  asyncHandler(getMyAccessStatus),
);

staffAccessRouter.get(
  "/",
  requirePermission("users.manage_permissions"),
  asyncHandler(getPolicy),
);

staffAccessRouter.put(
  "/",
  requirePermission("users.manage_permissions"),
  asyncHandler(updatePolicy),
);
