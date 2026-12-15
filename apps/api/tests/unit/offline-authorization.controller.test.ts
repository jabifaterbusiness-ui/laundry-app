import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import type { Request, Response } from "express";

const mocks = vi.hoisted(() => ({
  config: { offlineGrantPrivateKey: "", log: { level: "silent" }, isProduction: true },
  findUser: vi.fn(),
  getPermissions: vi.fn(),
  requireActiveSubscription: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("../../src/config/index.js", () => ({ config: mocks.config }));
vi.mock("../../src/lib/prisma.js", () => ({ prisma: { user: { findUnique: mocks.findUser } } }));
vi.mock("../../src/lib/audit.js", () => ({ recordAuditEvent: mocks.audit }));
vi.mock("../../src/modules/permissions/permissions.service.js", () => ({ getEffectivePermissionCodes: mocks.getPermissions }));
vi.mock("../../src/modules/subscriptions/subscriptions.service.js", () => ({
  requireActiveSubscription: mocks.requireActiveSubscription,
}));

import { issueOfflineAuthorization } from "../../src/modules/auth/offline-authorization.controller.js";

const branchId = "11111111-1111-4111-8111-111111111111";
let devicePublicKey: { kty: string; crv: string; x: string; y: string; ext?: boolean; key_ops?: string[] };
let deviceProof: { challenge: string; signature: string };

function mockRequest(overrides: Record<string, unknown> = {}) {
  return {
    user: { id: "user-1", businessId: "business-1", securityRole: "BUSINESS_OWNER" },
    body: { branchId, devicePublicKey, deviceProof },
    correlationId: "correlation-1",
    ...overrides,
  } as unknown as Request;
}

function mockResponse() {
  const response = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  return response as unknown as Response & typeof response;
}

beforeEach(() => {
  vi.clearAllMocks();
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  mocks.config.offlineGrantPrivateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  (globalThis as typeof globalThis & { __offlineTestPublicKey?: string }).__offlineTestPublicKey =
    pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const devicePair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  devicePublicKey = devicePair.publicKey.export({ format: "jwk" }) as NonNullable<typeof devicePublicKey>;
  const challenge = Buffer.alloc(32, 7).toString("base64url");
  const proofMessage = `user-1\u0000${branchId}\u0000${challenge}`;
  deviceProof = {
    challenge,
    signature: sign("sha256", Buffer.from(proofMessage), {
      key: devicePair.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url"),
  };
  mocks.findUser.mockResolvedValue({
    id: "user-1",
    email: "owner@example.test",
    username: "owner",
    fullName: "Synthetic Owner",
    role: "Owner",
    securityRole: "BUSINESS_OWNER",
    businessId: "business-1",
    isActive: true,
    business: { isActive: true },
    branches: [{ branch: { id: branchId, name: "Test Branch", businessId: "business-1" } }],
  });
  mocks.getPermissions.mockResolvedValue(["orders.create", "orders.view"]);
  mocks.requireActiveSubscription.mockResolvedValue({
    endsAt: new Date((Math.floor(Date.now() / 1000) + 72 * 60 * 60) * 1000),
  });
  mocks.audit.mockResolvedValue(undefined);
});

describe("offline authorization controller", () => {
  it("issues a signed, branch-scoped grant capped at 48 hours with no session tokens", async () => {
    const response = mockResponse();
    await issueOfflineAuthorization(mockRequest(), response);
    const result = response.json.mock.calls[0]?.[0] as { grant: string; issuedAt: number; expiresAt: number };
    const [payload, encodedSignature] = result.grant.split(".");
    const valid = verify(
      "sha256",
      Buffer.from(payload!),
      {
        key: (globalThis as typeof globalThis & { __offlineTestPublicKey?: string }).__offlineTestPublicKey!,
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(encodedSignature!, "base64url"),
    );
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Record<string, unknown>;

    expect(response.status).toHaveBeenCalledWith(200);
    expect(valid).toBe(true);
    expect(result.expiresAt - result.issuedAt).toBe(48 * 60 * 60);
    expect(claims).toMatchObject({ sub: "user-1", businessId: "business-1", branchId, aud: "laundryangel-web" });
    expect(claims.workspaceKey).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(claims).not.toHaveProperty("email");
    expect(claims.user).toMatchObject({ email: "", username: null });
    expect(JSON.stringify(result)).not.toMatch(/accessToken|refreshToken|password/i);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "user.offline_authorization_issued" }));
  });

  it("caps the grant at the subscription end when fewer than 48 hours remain", async () => {
    const expectedIssuedAt = Math.floor(Date.now() / 1000);
    const subscriptionEndsAt = new Date((expectedIssuedAt + 24 * 60 * 60) * 1000);
    mocks.requireActiveSubscription.mockResolvedValueOnce({ endsAt: subscriptionEndsAt });

    const response = mockResponse();
    await issueOfflineAuthorization(mockRequest(), response);

    const result = response.json.mock.calls[0]?.[0] as {
      issuedAt: number;
      expiresAt: number;
    };

    expect(result.expiresAt).toBe(Math.floor(subscriptionEndsAt.getTime() / 1000));
    expect(result.expiresAt - result.issuedAt).toBe(24 * 60 * 60);
    expect(mocks.requireActiveSubscription).toHaveBeenCalledWith("business-1");
  });

  it("does not issue an offline grant when the subscription is expired", async () => {
    mocks.requireActiveSubscription.mockRejectedValueOnce(
      Object.assign(new Error("Business subscription has expired"), { statusCode: 402 }),
    );

    await expect(
      issueOfflineAuthorization(mockRequest(), mockResponse()),
    ).rejects.toMatchObject({ statusCode: 402 });

    expect(mocks.getPermissions).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("refuses a branch not granted to the current active account", async () => {
    mocks.findUser.mockResolvedValueOnce({
      id: "user-1", isActive: true, businessId: "business-1", business: { isActive: true }, branches: [],
    });
    await expect(issueOfflineAuthorization(mockRequest(), mockResponse())).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });
});
