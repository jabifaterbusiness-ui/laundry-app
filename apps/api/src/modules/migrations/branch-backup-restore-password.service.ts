import { randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import { decryptBackupData, encryptBackupData } from "./backup-crypto.service.js";

function encryptPassword(password: string, businessId: string, branchId: string): string {
  return encryptBackupData(Buffer.from(password, "utf8"), {
    businessId: `${businessId}:branch:${branchId}`,
    purpose: "restore-password",
  }).toString("base64");
}

function decryptPassword(ciphertext: string, businessId: string, branchId: string): string {
  return decryptBackupData(Buffer.from(ciphertext, "base64"), {
    businessId: `${businessId}:branch:${branchId}`,
    purpose: "restore-password",
  }).toString("utf8");
}

async function assertBranch(businessId: string, branchId: string) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, businessId },
    select: { id: true },
  });
  if (!branch) throw new AppError("Branch not found.", 404);
}

async function getCredential(businessId: string, branchId: string) {
  const credential = await prisma.branchBackupCredential.findUnique({
    where: { branchId },
    select: { businessId: true, passwordCiphertext: true },
  });
  if (credential && credential.businessId !== businessId) {
    throw new AppError("Branch restoration credential is outside this business.", 403);
  }
  return credential;
}

export async function getBranchRestorePassword(businessId: string, branchId: string) {
  await assertBranch(businessId, branchId);
  let credential = await getCredential(businessId, branchId);
  if (!credential) {
    const generated = randomBytes(24).toString("base64url");
    await prisma.branchBackupCredential.upsert({
      where: { branchId },
      create: {
        businessId,
        branchId,
        passwordCiphertext: encryptPassword(generated, businessId, branchId),
      },
      update: {},
    });
    credential = await getCredential(businessId, branchId);
    if (!credential) throw new AppError("Could not initialize the branch restoration password.", 503);
  }
  try {
    return decryptPassword(credential.passwordCiphertext, businessId, branchId);
  } catch {
    throw new AppError("The branch restoration password cannot be decrypted. Contact management.", 503);
  }
}

export async function changeBranchRestorePassword(
  businessId: string,
  branchId: string,
  password: string,
) {
  await assertBranch(businessId, branchId);
  await getCredential(businessId, branchId);
  await prisma.branchBackupCredential.upsert({
    where: { branchId },
    create: {
      businessId,
      branchId,
      passwordCiphertext: encryptPassword(password, businessId, branchId),
    },
    update: { passwordCiphertext: encryptPassword(password, businessId, branchId) },
  });
}

export async function verifyBranchRestorePassword(
  businessId: string,
  branchId: string,
  submitted: string | undefined,
) {
  await assertBranch(businessId, branchId);
  const credential = await getCredential(businessId, branchId);
  if (!credential) {
    throw new AppError("A restoration password has not been configured. Please contact management.", 409);
  }
  if (typeof submitted !== "string") {
    throw new AppError("The restoration password is required.", 422);
  }
  let expected: Buffer;
  try {
    expected = Buffer.from(decryptPassword(credential.passwordCiphertext, businessId, branchId), "utf8");
  } catch {
    throw new AppError("The branch restoration password cannot be verified. Contact management.", 503);
  }
  const actual = Buffer.from(submitted, "utf8");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new AppError("The restoration password is incorrect. Please contact management.", 403);
  }
}
