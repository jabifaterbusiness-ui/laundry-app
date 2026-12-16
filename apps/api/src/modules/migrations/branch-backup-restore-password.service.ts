import { randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import { decryptBackupData, encryptBackupData } from "./backup-crypto.service.js";

function encryptPassword(password: string, branchId: string): string {
  return encryptBackupData(Buffer.from(password, "utf8"), {
    businessId: branchId,
    purpose: "restore-password",
  }).toString("base64");
}

function decryptPassword(ciphertext: string, branchId: string): string {
  return decryptBackupData(Buffer.from(ciphertext, "base64"), {
    businessId: branchId,
    purpose: "restore-password",
  }).toString("utf8");
}

async function getBranch(businessId: string, branchId: string) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, businessId },
    select: { id: true, backupRestorePasswordCiphertext: true },
  });
  if (!branch) throw new AppError("Branch not found.", 404);
  return branch;
}

export async function getBranchRestorePassword(businessId: string, branchId: string) {
  let branch = await getBranch(businessId, branchId);
  let ciphertext = branch.backupRestorePasswordCiphertext;
  if (!ciphertext) {
    const generated = randomBytes(24).toString("base64url");
    await prisma.branch.updateMany({
      where: { id: branchId, businessId, backupRestorePasswordCiphertext: null },
      data: { backupRestorePasswordCiphertext: encryptPassword(generated, branchId) },
    });
    branch = await getBranch(businessId, branchId);
    ciphertext = branch.backupRestorePasswordCiphertext;
    if (!ciphertext) throw new AppError("Could not initialize the branch restoration password.", 503);
  }
  try {
    return decryptPassword(ciphertext, branchId);
  } catch {
    throw new AppError("The branch restoration password cannot be decrypted. Contact management.", 503);
  }
}

export async function changeBranchRestorePassword(
  businessId: string,
  branchId: string,
  password: string,
) {
  const ciphertext = encryptPassword(password, branchId);
  const result = await prisma.branch.updateMany({
    where: { id: branchId, businessId },
    data: { backupRestorePasswordCiphertext: ciphertext },
  });
  if (!result.count) throw new AppError("Branch not found.", 404);
}

export async function verifyBranchRestorePassword(
  businessId: string,
  branchId: string,
  submitted: string | undefined,
) {
  const branch = await getBranch(businessId, branchId);
  if (!branch.backupRestorePasswordCiphertext) {
    throw new AppError("A restoration password has not been configured. Please contact management.", 409);
  }
  if (typeof submitted !== "string") {
    throw new AppError("The restoration password is required.", 422);
  }
  let expected: Buffer;
  try {
    expected = Buffer.from(decryptPassword(branch.backupRestorePasswordCiphertext, branchId), "utf8");
  } catch {
    throw new AppError("The branch restoration password cannot be verified. Contact management.", 503);
  }
  const actual = Buffer.from(submitted, "utf8");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new AppError("The restoration password is incorrect. Please contact management.", 403);
  }
}
