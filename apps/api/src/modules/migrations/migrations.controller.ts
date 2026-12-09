import type { Request, Response } from "express";
import { z } from "zod";
import { config } from "../../config/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { analyzeMigrationSource, getMigrationJob, importMigrationJob } from "./migration.service.js";
import { exportBusinessBackup, restoreBusinessBackup } from "./backup.service.js";
import { changeBusinessRestorePassword, getBusinessRestorePassword, verifyBusinessRestorePassword } from "./backup-restore-password.service.js";

function requireBusinessId(req: Request): string {
  if (!req.user?.businessId) throw new AppError("This action requires an account scoped to a business", 403);
  return req.user.businessId;
}

async function readRawBody(
  req: Request,
  minBytes: number,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(req.headers["content-length"] ?? 0);

  if (declared > maxBytes) {
    throw new AppError(`Uploaded file is too large. Maximum size is ${(maxBytes / (1024 * 1024)).toLocaleString("en-US", { maximumFractionDigits: 2 })} MiB.`, 413);
  }

  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;

    if (total > maxBytes) {
      throw new AppError(`Uploaded file is too large. Maximum size is ${(maxBytes / (1024 * 1024)).toLocaleString("en-US", { maximumFractionDigits: 2 })} MiB.`, 413);
    }

    chunks.push(buffer);
  }

  if (total < minBytes) {
    throw new AppError("Uploaded file is empty.", 422);
  }

  return Buffer.concat(chunks);
}

const importSchema = z.object({
  duplicatePolicy: z.enum(["skip", "merge", "create"]).default("skip"),
  confirm: z.literal(true),
  mapping: z.object({
    name: z.string().optional(), firstName: z.string().optional(), lastName: z.string().optional(),
    phone: z.string().optional(), email: z.string().optional(), address: z.string().optional(), notes: z.string().optional(),
  }).optional(),
});

const restoreSchema = z.object({ password: z.string().min(5).optional() });
const restorePasswordSchema = z.object({ password: z.string().min(12).max(256) }).strict();

export async function getRestorePassword(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const password = await getBusinessRestorePassword(businessId);
  await recordAuditEvent({ action: "backup.restore_password.viewed", entityType: "Business", entityId: businessId, businessId, actorUserId: req.user!.id, correlationId: req.correlationId ?? null });
  res.status(200).json({ password });
}

export async function setRestorePassword(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const { password } = restorePasswordSchema.parse(req.body);
  await changeBusinessRestorePassword(businessId, password);
  await recordAuditEvent({ action: "backup.restore_password.changed", entityType: "Business", entityId: businessId, businessId, actorUserId: req.user!.id, correlationId: req.correlationId ?? null });
  res.status(200).json({ updated: true });
}

export async function analyze(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const userId = req.user!.id;
  const sourceNameHeader = req.headers["x-file-name"];
  const sourceName = typeof sourceNameHeader === "string" && sourceNameHeader.trim() ? sourceNameHeader.trim() : "uploaded-backup";
  const buffer = await readRawBody(req, config.migrations.minUploadBytes, config.migrations.maxUploadBytes);
  const result = await analyzeMigrationSource({ businessId, userId, sourceName, buffer });
  await recordAuditEvent({ action: "migration.analyzed", entityType: "MigrationJob", entityId: result.job.id, businessId, actorUserId: userId, correlationId: req.correlationId ?? null, metadata: { sourceType: result.job.sourceType, sourceName, files: result.summary.files, records: result.summary.records, customers: result.summary.supported.customers } });
  res.status(201).json(result);
}

export async function getJob(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const job = await getMigrationJob(businessId, req.params.id!);
  res.status(200).json(job);
}

export async function importJob(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const input = importSchema.parse(req.body);
  const userId = req.user!.id;
  const jobId = req.params.id!;
  const result = await importMigrationJob({
    businessId,
    userId,
    jobId,
    duplicatePolicy: input.duplicatePolicy,
    ...(input.mapping ? { mapping: input.mapping } : {}),
  });
  await recordAuditEvent({
    action: "migration.imported",
    entityType: "MigrationJob",
    entityId: jobId,
    businessId,
    actorUserId: userId,
    correlationId: req.correlationId ?? null,
    metadata: {
      duplicatePolicy: result.duplicatePolicy,
      customersCreated: result.imported.customersCreated,
      customersMerged: result.imported.customersMerged,
      customersSkipped: result.imported.customersSkipped,
      invalidRows: result.imported.invalidRows,
    },
  });
  res.status(200).json(result);
}

export async function exportBackup(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const backup = await exportBusinessBackup(
    businessId,
    req.user!.id,
  );
  res.status(200);
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="laundry-backup-${new Date().toISOString().slice(0, 10)}.laundry-backup"`);
  res.setHeader("X-Backup-Version", "2");
  res.send(backup);
}

export async function restoreBackup(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const passwordHeader = req.headers["x-backup-password"];
  const password =
    typeof passwordHeader === "string"
      ? restoreSchema.parse({ password: passwordHeader }).password
      : undefined;
  const organizationPasswordHeader = req.headers["x-organization-restore-password"];
  const organizationPassword = typeof organizationPasswordHeader === "string" ? organizationPasswordHeader : undefined;

  const reasonHeader = req.headers["x-restore-reason"];
  if (typeof reasonHeader !== "string") {
    throw new AppError("A restore reason is required.", 422);
  }
  const restoreReason = reasonHeader.trim();
  if (restoreReason.length < 10 || restoreReason.length > 500) {
    throw new AppError("Restore reason must be between 10 and 500 characters.", 422);
  }

  const buffer = await readRawBody(req, config.migrations.minUploadBytes, config.migrations.maxUploadBytes);
  await verifyBusinessRestorePassword(businessId, organizationPassword);
  const result = await restoreBusinessBackup(
    businessId,
    req.user!.id,
    buffer,
    password,
    restoreReason,
  );
  res.status(200).json(result);
}
