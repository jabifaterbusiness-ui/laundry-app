import { Router } from "express";
import { requireAuth, requirePlatformBusinessContext, requireSensitiveAuthorization } from "../auth/auth.middleware.js";
import { asyncHandler } from "../../middleware/async-handler.js";
import { requireAnyPermission, requirePermission } from "../../middleware/permissions.js";
import { requireBranchContext } from "../../middleware/branch-context.js";
import {
  listBranchResourceSharesController,
  createBranchResourceShareController,
  deleteBranchResourceShareController,
} from "./branch-resource-sharing.controller.js";
import {
  exportBranchBackupController,
  restoreBranchBackupController,
  getBranchRestorePasswordController,
  setBranchRestorePasswordController,
} from "../migrations/branch-backup.controller.js";
import {
  list,
  get,
  getCurrentOrderPreferences,
  create,
  update,
  activate,
  deactivate,
  users,
  assignUser,
  removeUser,
} from "./branches.controller.js";

export const branchesRouter = Router();

branchesRouter.use(requireAuth, asyncHandler(requirePlatformBusinessContext));

branchesRouter.get(
  "/",
  requireAnyPermission(["branches.view", "branches.update"]),
  asyncHandler(list),
);

branchesRouter.get("/sharing", requirePermission("branches.view"), asyncHandler(listBranchResourceSharesController));
branchesRouter.post("/sharing", requirePermission("branches.update"), asyncHandler(createBranchResourceShareController));
branchesRouter.delete("/sharing/:id", requirePermission("branches.update"), asyncHandler(deleteBranchResourceShareController));

branchesRouter.get(
  "/current/order-preferences",
  asyncHandler(requireBranchContext),
  requireAnyPermission(["orders.create", "orders.update", "orders.view"]),
  asyncHandler(getCurrentOrderPreferences),
);

branchesRouter.post(
  "/:branchId/backup/export",
  asyncHandler(requireBranchContext),
  requirePermission("backups.run"),
  asyncHandler(exportBranchBackupController),
);
branchesRouter.post(
  "/:branchId/backup/restore",
  asyncHandler(requireBranchContext),
  requirePermission("backups.restore"),
  asyncHandler(requireSensitiveAuthorization),
  asyncHandler(restoreBranchBackupController),
);
branchesRouter.get(
  "/:branchId/backup/restore-password",
  asyncHandler(requireBranchContext),
  requirePermission("backups.restore_password.view"),
  asyncHandler(getBranchRestorePasswordController),
);
branchesRouter.put(
  "/:branchId/backup/restore-password",
  asyncHandler(requireBranchContext),
  requirePermission("backups.restore_password.manage"),
  asyncHandler(setBranchRestorePasswordController),
);

branchesRouter.get(
  "/:branchId",
  requirePermission("branches.view"),
  asyncHandler(get),
);

branchesRouter.post(
  "/",
  requirePermission("branches.create"),
  asyncHandler(create),
);

branchesRouter.patch(
  "/:branchId",
  requirePermission("branches.update"),
  asyncHandler(update),
);

branchesRouter.patch(
  "/:branchId/activate",
  requirePermission("branches.activate"),
  asyncHandler(activate),
);

branchesRouter.patch(
  "/:branchId/deactivate",
  requirePermission("branches.deactivate"),
  asyncHandler(deactivate),
);

branchesRouter.get(
  "/:branchId/users",
  requireAnyPermission([
    "branches.view",
    "branches.manage_users",
    "compensation.view",
    "compensation.manage",
    "ious.manage",
    "loans.manage",
    "repayments.manage",
  ]),
  asyncHandler(users),
);

branchesRouter.post(
  "/:branchId/users/:userId",
  requirePermission("branches.manage_users"),
  asyncHandler(assignUser),
);

branchesRouter.delete(
  "/:branchId/users/:userId",
  requirePermission("branches.manage_users"),
  asyncHandler(removeUser),
);
