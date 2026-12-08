import { createHash, createHmac, createPublicKey, sign, verify } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import type { AuthenticatedUser } from "@laundry-app/shared";
import { config } from "../../config/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { getEffectivePermissionCodes } from "../permissions/permissions.service.js";
import { requireActiveSubscription } from "../subscriptions/subscriptions.service.js";

const requestSchema = z.object({
  branchId: z.string().uuid(),
  devicePublicKey: z.object({
    kty: z.literal("EC"),
    crv: z.literal("P-256"),
    x: z.string().min(40).max(50),
    y: z.string().min(40).max(50),
    ext: z.literal(true).optional(),
    key_ops: z.array(z.literal("verify")).optional(),
  }).strict(),
  deviceProof: z.object({
    challenge: z.string().min(40).max(50),
    signature: z.string().min(80).max(100),
  }).strict(),
}).strict();

const MAX_OFFLINE_GRANT_SECONDS = 48 * 60 * 60;

function deviceThumbprint(key: { crv: string; kty: string; x: string; y: string }) {
  const canonical = JSON.stringify({ crv: key.crv, kty: key.kty, x: key.x, y: key.y });
  return createHash("sha256").update(canonical).digest("base64url");
}

export async function issueOfflineAuthorization(req: Request, res: Response) {
  if (!req.user) throw new AppError("Authentication required", 401);
  if (!req.user.businessId) {
    throw new AppError("Offline access requires a business account", 403);
  }
  if (!config.offlineGrantPrivateKey) {
    throw new AppError("Offline authorization is not configured", 503);
  }

  const { branchId, devicePublicKey, deviceProof } = requestSchema.parse(req.body);
  const proofMessage = `${req.user.id}\u0000${branchId}\u0000${deviceProof.challenge}`;
  let deviceProofValid = false;
  try {
    deviceProofValid = verify(
      "sha256",
      Buffer.from(proofMessage),
      {
        key: createPublicKey({ key: devicePublicKey, format: "jwk" }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(deviceProof.signature, "base64url"),
    );
  } catch {
    deviceProofValid = false;
  }
  if (!deviceProofValid) throw new AppError("Offline device registration proof is invalid", 400);
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: {
      id: true,
      email: true,
      username: true,
      fullName: true,
      role: true,
      securityRole: true,
      businessId: true,
      isActive: true,
      business: { select: { isActive: true } },
      branches: {
        where: { branchId, branch: { isActive: true } },
        select: { branch: { select: { id: true, name: true, businessId: true } } },
      },
    },
  });

  const branch = user?.branches[0]?.branch;
  if (!user?.isActive || !user.business?.isActive || !branch || branch.businessId !== user.businessId) {
    throw new AppError("Offline authorization is unavailable for this account and branch", 403);
  }

  const subscription = await requireActiveSubscription(user.businessId);

  const now = Math.floor(Date.now() / 1000);
  const subscriptionEndsAt = Math.floor(subscription.endsAt.getTime() / 1000);
  const grantExpiresAt = Math.min(
    now + MAX_OFFLINE_GRANT_SECONDS,
    subscriptionEndsAt,
  );

  if (grantExpiresAt <= now) {
    throw new AppError(
      "Business subscription has expired. Please renew to continue.",
      402,
    );
  }

  const permissions = await getEffectivePermissionCodes(
    user.businessId,
    user.id,
    user.securityRole,
  );
  const claims = {
    iss: "laundryangel-offline",
    aud: "laundryangel-web",
    iat: now,
    exp: grantExpiresAt,
    sub: user.id,
    email: user.email,
    businessId: user.businessId,
    branchId: branch.id,
    deviceThumbprint: deviceThumbprint(devicePublicKey),
    // Keep the local workspace key stable across password changes and lease
    // renewals. The signed grant is encrypted under the user's password before
    // it is stored in the browser.
    workspaceKey: createHmac("sha256", config.offlineGrantPrivateKey)
      .update(`laundryangel-workspace-v1\u0000${user.id}\u0000${user.businessId}\u0000${branch.id}`)
      .digest("base64url"),
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      securityRole: user.securityRole,
      businessId: user.businessId,
      branches: [{ id: branch.id, name: branch.name }],
      permissions,
    } satisfies AuthenticatedUser,
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = sign("sha256", Buffer.from(payload), {
    key: config.offlineGrantPrivateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");

  await recordAuditEvent({
    action: "user.offline_authorization_issued",
    entityType: "User",
    entityId: user.id,
    businessId: user.businessId,
    branchId: branch.id,
    actorUserId: user.id,
    correlationId: req.correlationId ?? null,
    metadata: { expiresAt: new Date(claims.exp * 1000).toISOString() },
  });

  res.status(200).json({ grant: `${payload}.${signature}`, issuedAt: now, expiresAt: claims.exp });
}
