// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDB } from "idb";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import type { AuthenticatedUser } from "@laundry-app/shared";

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("./api-client.js", () => ({ apiFetch: mocks.apiFetch }));

import { createOfflineAuthorization, unlockOfflineAuthorization } from "./offline-authorization.js";

const DB_NAME = "laundry-app-offline-authorization";
let privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"];
let publicKeyPem = "";
const issuedAt = 1_800_000_000;
let mockNow = 1_800_000_000_000;
let mockMonotonicNow = 10_000;
const user = {
  id: "user-a",
  email: "offline@example.test",
  username: "offline-user",
  fullName: "Offline User",
  role: "Owner",
  securityRole: "BUSINESS_OWNER",
  businessId: "business-a",
  branches: [{ id: "branch-a", name: "Main" }],
  permissions: ["orders.create", "orders.view"],
} as unknown as AuthenticatedUser;

function base64Url(value: Buffer) {
  return value.toString("base64url");
}

function signedGrant(branchId: string, devicePublicKey: JsonWebKey) {
  const deviceThumbprint = createHash("sha256")
    .update(JSON.stringify({ crv: devicePublicKey.crv, kty: devicePublicKey.kty, x: devicePublicKey.x, y: devicePublicKey.y }))
    .digest("base64url");
  const claims = {
    iss: "laundryangel-offline",
    aud: "laundryangel-web",
    iat: issuedAt,
    exp: issuedAt + 48 * 60 * 60,
    sub: user.id,
    businessId: user.businessId,
    branchId,
    deviceThumbprint,
    workspaceKey: createHash("sha256").update(`${user.id}:${user.businessId}:${branchId}`).digest("base64url"),
    user: { ...user, email: "", username: null },
  };
  const payload = base64Url(Buffer.from(JSON.stringify(claims)));
  const signature = sign("sha256", Buffer.from(payload), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${payload}.${base64Url(signature)}`;
}

beforeEach(async () => {
  const db = await openDB(DB_NAME, 1, {
    upgrade(database) {
      if (!database.objectStoreNames.contains("credentials")) database.createObjectStore("credentials");
    },
  });
  await db.clear("credentials");
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  privateKey = pair.privateKey;
  publicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  vi.stubEnv("VITE_OFFLINE_GRANT_PUBLIC_KEY", publicKeyPem);
  mocks.apiFetch.mockImplementation(async (_path: string, options: { body: string }) => {
    const request = JSON.parse(options.body) as { branchId: string; devicePublicKey: JsonWebKey };
    return {
      grant: signedGrant(request.branchId, request.devicePublicKey),
      issuedAt,
      expiresAt: issuedAt + 48 * 60 * 60,
    };
  });
  mockNow = issuedAt * 1000;
  vi.spyOn(Date, "now").mockImplementation(() => mockNow);
  vi.spyOn(performance, "now").mockImplementation(() => mockMonotonicNow);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  const db = await openDB(DB_NAME);
  await db.clear("credentials");
});

describe("offline authorization", () => {
  it("encrypts a signed, device-bound lease and unlocks only with the account password", async () => {
    const created = await createOfflineAuthorization(user, "branch-a", "online-token", "strong synthetic password");
    expect(created.expiresAt).toBe(mockMonotonicNow + 48 * 60 * 60 * 1000);

    const db = await openDB(DB_NAME);
    const record = await db.get("credentials", user.id);
    expect(record?.devicePrivateKey.extractable).toBe(false);
    expect(record && "email" in record).toBe(false);
    expect(await db.get("credentials", user.email)).toBeUndefined();
    expect(await db.getAllKeys("credentials")).not.toContain(user.email);
    await expect(crypto.subtle.exportKey("jwk", record!.devicePrivateKey)).rejects.toThrow();
    expect(new TextDecoder().decode(record?.ciphertext)).not.toContain(user.email);

    await expect(unlockOfflineAuthorization("wrong password"))
      .rejects.toThrow("could not unlock");
    const unlocked = await unlockOfflineAuthorization("strong synthetic password");
    expect(unlocked).toMatchObject({ user: { id: user.id }, branchId: "branch-a" });
    expect(unlocked.user.email).toBe("");
    expect(unlocked.user.username).toBeNull();
    expect(unlocked.expiresAt).toBe(created.expiresAt);
  });

  it("migrates legacy email-keyed offline records without retaining the email", async () => {
    await createOfflineAuthorization(user, "branch-a", "online-token", "strong synthetic password");
    const db = await openDB(DB_NAME);
    const current = await db.get("credentials", user.id);
    expect(current).toBeDefined();
    const passwordKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode("strong synthetic password"),
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    const legacyKey = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: current!.salt, iterations: 600_000, hash: "SHA-256" },
      passwordKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const clear = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: current!.iv, additionalData: new TextEncoder().encode("laundryangel-offline-authorization-v2") },
      legacyKey,
      current!.ciphertext,
    );
    const [encodedLegacyPayload] = new TextDecoder().decode(clear).split(".");
    const legacyClaims = JSON.parse(Buffer.from(encodedLegacyPayload!, "base64url").toString("utf8")) as Record<string, unknown>;
    legacyClaims.email = user.email;
    legacyClaims.user = user;
    const legacyPayload = Buffer.from(JSON.stringify(legacyClaims)).toString("base64url");
    const legacySignature = sign("sha256", Buffer.from(legacyPayload), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    const legacyGrant = new TextEncoder().encode(`${legacyPayload}.${legacySignature}`);
    const legacyIv = crypto.getRandomValues(new Uint8Array(12));
    const legacyCiphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: legacyIv, additionalData: new TextEncoder().encode(user.email) },
      legacyKey,
      legacyGrant,
    );
    await db.put("credentials", {
      email: user.email,
      salt: current!.salt,
      iv: legacyIv,
      ciphertext: legacyCiphertext,
      devicePrivateKey: current!.devicePrivateKey,
      devicePublicKey: current!.devicePublicKey,
      lastObservedAt: current!.lastObservedAt,
      grantExpiresAt: current!.grantExpiresAt,
    }, user.email);
    await db.delete("credentials", user.id);

    await expect(unlockOfflineAuthorization("strong synthetic password"))
      .resolves.toMatchObject({ user: { id: user.id } });

    const migrated = await db.get("credentials", user.id);
    expect(migrated && "email" in migrated).toBe(false);
    expect(await db.get("credentials", user.email)).toBeUndefined();
    expect(await db.getAllKeys("credentials")).not.toContain(user.email);
  });

  it("accepts the public verification key with escaped PEM newlines from Docker build arguments", async () => {
    vi.stubEnv("VITE_OFFLINE_GRANT_PUBLIC_KEY", publicKeyPem.replace(/\n/gu, "\\n"));
    await expect(createOfflineAuthorization(user, "branch-a", "online-token", "strong synthetic password"))
      .resolves.toMatchObject({ expiresAt: mockMonotonicNow + 48 * 60 * 60 * 1000 });
  });

  it("keeps existing workspace ciphertext readable when the lease renews with the same password", async () => {
    const first = await createOfflineAuthorization(user, "branch-a", "online-token", "strong synthetic password");
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const clear = new TextEncoder().encode("previously saved workspace");
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, first.encryptionKey, clear);

    const renewed = await createOfflineAuthorization(user, "branch-a", "renewed-online-token", "replacement password after reset");
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, renewed.encryptionKey, ciphertext);

    expect(new TextDecoder().decode(decrypted)).toBe("previously saved workspace");
    await expect(unlockOfflineAuthorization("replacement password after reset"))
      .resolves.toMatchObject({ user: { id: user.id }, branchId: "branch-a" });
    await expect(unlockOfflineAuthorization("strong synthetic password"))
      .rejects.toThrow("could not unlock");
  });

  it("uses monotonic time despite wall-clock changes and expires at the original 48-hour deadline", async () => {
    const created = await createOfflineAuthorization(user, "branch-a", "online-token", "strong synthetic password");

    mockNow += 30 * 24 * 60 * 60 * 1000;
    mockMonotonicNow += 60 * 60 * 1000;
    await expect(unlockOfflineAuthorization("strong synthetic password"))
      .resolves.toMatchObject({ user: { id: user.id } });

    mockNow -= 60 * 60 * 1000;
    mockMonotonicNow = created.expiresAt;
    await expect(unlockOfflineAuthorization("strong synthetic password"))
      .rejects.toThrow("authorization has expired");
  });

  it("unlocks a still-valid offline authorization after a page or browser restart", async () => {
    const created = await createOfflineAuthorization(user, "branch-a", "online-token", "strong synthetic password");
    vi.resetModules();
    const restartedModule = await import("./offline-authorization.js");
    const unlocked = await restartedModule.unlockOfflineAuthorization("strong synthetic password");
    expect(unlocked).toMatchObject({ user: { id: user.id }, branchId: "branch-a" });
    expect(unlocked.expiresAt).toBe(created.expiresAt);
  });

  it("rejects offline unlock when the device clock moved materially backwards after restart", async () => {
    await createOfflineAuthorization(user, "branch-a", "online-token", "strong synthetic password");
    mockNow -= 10 * 60 * 1000;
    vi.resetModules();
    const restartedModule = await import("./offline-authorization.js");
    await expect(restartedModule.unlockOfflineAuthorization("strong synthetic password"))
      .rejects.toThrow("device clock moved backwards");
  });

  it("rejects an offline authorization after its signed 48-hour expiry across restart", async () => {
    await createOfflineAuthorization(user, "branch-a", "online-token", "strong synthetic password");
    mockNow += 48 * 60 * 60 * 1000;
    vi.resetModules();
    const restartedModule = await import("./offline-authorization.js");
    await expect(restartedModule.unlockOfflineAuthorization("strong synthetic password"))
      .rejects.toThrow("authorization has expired");
  });
});
