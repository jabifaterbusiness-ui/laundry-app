import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "../../config/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { exportBranchBackup, restoreBranchBackup } from "./branch-backup.service.js";
import {
  changeBranchRestorePassword,
  getBranchRestorePassword,
  verifyBranchRestorePassword,
} from "./branch-backup-restore-password.service.js";

function branchScope(req: Request) {
  if (!req.user?.businessId) {
    throw new AppError("This action requires an account scoped to a business.", 403);
  }
  const branchId = z.string().uuid().parse(req.params.branchId);
  if (req.branchId !== branchId) {
    throw new AppError("The selected branch does not match the requested backup scope.", 403);
  }
  return { businessId: req.user.businessId, branchId };
}

async function readBranchBackupBody(req: Request): Promise<Buffer> {
  const maxBytes = config.migrations.maxUploadBytes;
  const minBytes = config.migrations.minUploadBytes;
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > maxBytes) throw new AppError("Uploaded branch backup file is too large.", 413);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) throw new AppError("Uploaded branch backup file is too large.", 413);
    chunks.push(buffer);
  }
  if (total < minBytes) throw new AppError("Uploaded branch backup file is empty or incomplete.", 422);
  return Buffer.concat(chunks);
}

const branchRestorePasswordSchema = z.object({
  password: z.string().min(12).max(256),
}).strict();

export async function exportBranchBackupController(req: Request, res: Response) {
  const { businessId, branchId } = branchScope(req);
  const artifact = await exportBranchBackup(businessId, branchId);
  await recordAuditEvent({
    action: "backup.branch_exported",
    entityType: "BranchBackup",
    entityId: branchId,
    businessId,
    branchId,
    actorUserId: req.user!.id,
    correlationId: req.correlationId ?? null,
    metadata: { checksumSha256: artifact.checksumSha256, sizeBytes: artifact.sizeBytes, counts: artifact.counts },
  });
  res.status(200);
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="laundryangel-branch-backup-${new Date().toISOString().slice(0, 10)}.laundry-branch-backup"`);
  res.setHeader("X-Backup-Version", "1");
  res.setHeader("X-Backup-Scope", "branch");
  res.send(artifact.encrypted);
}

export async function restoreBranchBackupController(req: Request, res: Response) {
  const { businessId, branchId } = branchScope(req);
  const submittedPassword = req.headers["x-branch-restore-password"];
  const restorePassword = typeof submittedPassword === "string" ? submittedPassword : undefined;
  const reasonHeader = req.headers["x-restore-reason"];
  if (typeof reasonHeader !== "string" || reasonHeader.trim().length < 10 || reasonHeader.trim().length > 500) {
    throw new AppError("Restore reason must be between 10 and 500 characters.", 422);
  }
  const buffer = await readBranchBackupBody(req);
  await verifyBranchRestorePassword(businessId, branchId, restorePassword);
  const result = await restoreBranchBackup(businessId, branchId, buffer);
  await recordAuditEvent({
    action: "backup.branch_restored",
    entityType: "BranchBackup",
    entityId: branchId,
    businessId,
    branchId,
    actorUserId: req.user!.id,
    correlationId: req.correlationId ?? null,
    metadata: { reason: reasonHeader.trim(), ...result },
  });
  res.status(200).json(result);
}

export async function getBranchRestorePasswordController(req: Request, res: Response) {
  const { businessId, branchId } = branchScope(req);
  const password = await getBranchRestorePassword(businessId, branchId);
  await recordAuditEvent({
    action: "backup.branch_restore_password.viewed",
    entityType: "Branch",
    entityId: branchId,
    businessId,
    branchId,
    actorUserId: req.user!.id,
    correlationId: req.correlationId ?? null,
  });
  res.status(200).json({ password });
}

export async function setBranchRestorePasswordController(req: Request, res: Response) {
  const { businessId, branchId } = branchScope(req);
  const { password } = branchRestorePasswordSchema.parse(req.body);
  await changeBranchRestorePassword(businessId, branchId, password);
  await recordAuditEvent({
    action: "backup.branch_restore_password.changed",
    entityType: "Branch",
    entityId: branchId,
    businessId,
    branchId,
    actorUserId: req.user!.id,
    correlationId: req.correlationId ?? null,
  });
  res.status(200).json({ updated: true });
}
