import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { AuthenticatedUser } from "@laundry-app/shared";
import { apiFetch } from "./api-client.js";

const DB_NAME = "laundry-app-offline-authorization";
const MAX_GRANT_SECONDS = 48 * 60 * 60;
// Browser wall clocks and persisted timestamps are user-controlled. A
// monotonic deadline is trusted only in the JS realm that received the
// server-issued grant; it cannot be restored after reload or browser restart.
const monotonicExpiryByEmail = new Map<string, number>();
const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;

interface OfflineGrantClaims {
  iss: "laundryangel-offline";
  aud: "laundryangel-web";
  iat: number;
  exp: number;
  sub: string;
  email: string;
  businessId: string;
  branchId: string;
  deviceThumbprint: string;
  workspaceKey: string;
  user: AuthenticatedUser;
}

interface OfflineAuthorizationRecord {
  email: string;
  salt: Uint8Array;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  devicePrivateKey: CryptoKey;
  devicePublicKey: JsonWebKey;
  lastObservedAt?: number;
  grantExpiresAt?: number;
}

interface OfflineAuthDB extends DBSchema {
  credentials: {
    key: string;
    value: OfflineAuthorizationRecord;
  };
}

let dbPromise: Promise<IDBPDatabase<OfflineAuthDB>> | null = null;

function database() {
  dbPromise ??= openDB<OfflineAuthDB>(DB_NAME, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains("credentials")) {
        db.createObjectStore("credentials");
      }
    },
  });
  return dbPromise;
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function encodeBase64Url(value: Uint8Array) {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function decodeBase64Url(value: string) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function asArrayBuffer(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

function canonicalDeviceKey(key: JsonWebKey) {
  if (key.kty !== "EC" || key.crv !== "P-256" || !key.x || !key.y) {
    throw new Error("Offline authorization material is invalid.");
  }
  return JSON.stringify({ crv: key.crv, kty: key.kty, x: key.x, y: key.y });
}

async function deviceThumbprint(key: JsonWebKey) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalDeviceKey(key)),
  );
  return encodeBase64Url(new Uint8Array(digest));
}

async function deriveEncryptionKey(password: string, salt: Uint8Array) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: asArrayBuffer(salt), iterations: 600_000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function publicKeyFromPem(pem: string) {
  const normalizedPem = pem.replaceAll("\\n", "\n");
  const body = normalizedPem.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/gu, "");
  return Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
}

async function verifyGrant(grant: string): Promise<OfflineGrantClaims> {
  const publicPem = import.meta.env.VITE_OFFLINE_GRANT_PUBLIC_KEY;
  if (!publicPem) throw new Error("Offline authorization is not configured for this app.");
  const [encodedPayload, encodedSignature, extra] = grant.split(".");
  if (!encodedPayload || !encodedSignature || extra !== undefined) {
    throw new Error("Offline authorization is invalid.");
  }
  const payloadBytes = decodeBase64Url(encodedPayload);
  const signature = decodeBase64Url(encodedSignature);
  const verificationKey = await crypto.subtle.importKey(
    "spki",
    publicKeyFromPem(publicPem),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    verificationKey,
    signature,
    new TextEncoder().encode(encodedPayload),
  );
  if (!valid) throw new Error("Offline authorization is invalid.");
  const claims = JSON.parse(new TextDecoder().decode(payloadBytes)) as OfflineGrantClaims;
  if (
    claims.iss !== "laundryangel-offline" ||
    claims.aud !== "laundryangel-web" ||
    !claims.user ||
    claims.user.id !== claims.sub ||
    claims.user.email.toLowerCase() !== claims.email.toLowerCase() ||
    !claims.branchId ||
    !claims.businessId ||
    decodeBase64Url(claims.workspaceKey).byteLength !== 32 ||
    claims.exp <= claims.iat ||
    claims.exp - claims.iat > MAX_GRANT_SECONDS
  ) {
    throw new Error("Offline authorization is invalid.");
  }
  return claims;
}

function resolveOfflineLeaseDeadline(
  email: string,
  record: OfflineAuthorizationRecord,
  claims: OfflineGrantClaims,
) {
  const existingDeadline = monotonicExpiryByEmail.get(email);
  const monotonicNow = performance.now();

  if (existingDeadline !== undefined) {
    if (monotonicNow >= existingDeadline) {
      monotonicExpiryByEmail.delete(email);
      throw new Error("Offline authorization has expired. Connect and sign in again.");
    }
    return {
      deadline: existingDeadline,
      trustedNow: claims.exp * 1000 - (existingDeadline - monotonicNow),
    };
  }

  // Across browser restarts, compare the signed lease expiry with the device
  // clock and a persisted high-water mark. A clock rollback fails closed;
  // normal restarts no longer invalidate a still-live authorization.
  const wallNow = Date.now();
  const lastObservedAt = record.lastObservedAt ?? claims.iat * 1000;
  if (wallNow + CLOCK_ROLLBACK_TOLERANCE_MS < lastObservedAt) {
    throw new Error("The device clock moved backwards. Connect and sign in online to verify offline access safely.");
  }
  const trustedNow = Math.max(wallNow, lastObservedAt);
  const expiresAt = claims.exp * 1000;
  if (trustedNow >= expiresAt) {
    throw new Error("Offline authorization has expired. Connect and sign in again.");
  }

  return {
    deadline: monotonicNow + (expiresAt - trustedNow),
    trustedNow,
  };
}

export async function createOfflineAuthorization(
  user: AuthenticatedUser,
  branchId: string,
  accessToken: string,
  password: string,
) {
  const db = await database();
  const normalizedEmail = normalizeEmail(user.email);
  const existingRecord = await db.get("credentials", normalizedEmail);
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  );
  const devicePublicKey = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const encodedChallenge = encodeBase64Url(challenge);
  const proofMessage = `${user.id}\u0000${branchId}\u0000${encodedChallenge}`;
  const deviceProof = encodeBase64Url(new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.privateKey,
    new TextEncoder().encode(proofMessage),
  )));
  const signed = await apiFetch<{ grant: string; issuedAt: number; expiresAt: number }>(
    "/auth/offline-authorization",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({
        branchId,
        devicePublicKey,
        deviceProof: { challenge: encodedChallenge, signature: deviceProof },
      }),
    },
  );
  const claims = await verifyGrant(signed.grant);
  const thumbprint = await deviceThumbprint(devicePublicKey);
  if (
    claims.sub !== user.id ||
    claims.branchId !== branchId ||
    claims.businessId !== user.businessId ||
    claims.deviceThumbprint !== thumbprint ||
    signed.issuedAt !== claims.iat ||
    signed.expiresAt !== claims.exp
  ) {
    throw new Error("Offline authorization did not match the current account.");
  }

  const monotonicExpiry = performance.now() + (claims.exp - claims.iat) * 1000;
  monotonicExpiryByEmail.set(normalizedEmail, monotonicExpiry);

  // Keep the password-derived workspace key stable when a lease is renewed
  // with the same password. Otherwise existing encrypted workspace snapshots
  // would become unreadable after every successful online sign-in.
  const salt = existingRecord?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encryptionKey = await deriveEncryptionKey(password, salt);
  const workspaceEncryptionKey = await crypto.subtle.importKey(
    "raw",
    asArrayBuffer(decodeBase64Url(claims.workspaceKey)),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: asArrayBuffer(iv), additionalData: new TextEncoder().encode(normalizeEmail(user.email)) },
    encryptionKey,
    new TextEncoder().encode(signed.grant),
  );
  const record: OfflineAuthorizationRecord = {
    email: normalizedEmail,
    salt,
    iv,
    ciphertext,
    devicePrivateKey: keyPair.privateKey,
    devicePublicKey,
    lastObservedAt: claims.iat * 1000,
    grantExpiresAt: claims.exp * 1000,
  };
  await db.put("credentials", record, record.email);
  return { encryptionKey: workspaceEncryptionKey, expiresAt: monotonicExpiry };
}

export async function unlockOfflineAuthorization(email: string, password: string) {
  const normalizedEmail = normalizeEmail(email);
  const db = await database();
  const record = await db.get("credentials", normalizedEmail);
  if (!record) throw new Error("No offline workspace is available for this account.");

  const encryptionKey = await deriveEncryptionKey(password, record.salt);
  let grant: string;
  try {
    const clear = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asArrayBuffer(record.iv), additionalData: new TextEncoder().encode(normalizedEmail) },
      encryptionKey,
      record.ciphertext,
    );
    grant = new TextDecoder().decode(clear);
  } catch {
    throw new Error("The account password could not unlock this offline workspace.");
  }

  const claims = await verifyGrant(grant);
  if (claims.email.toLowerCase() !== normalizedEmail || claims.user.email.toLowerCase() !== normalizedEmail) {
    throw new Error("This offline authorization belongs to another account.");
  }
  const lease = resolveOfflineLeaseDeadline(normalizedEmail, record, claims);

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    record.devicePrivateKey,
    challenge,
  );
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    record.devicePublicKey,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const proofValid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    signature,
    challenge,
  );
  if (!proofValid || claims.deviceThumbprint !== await deviceThumbprint(record.devicePublicKey)) {
    throw new Error("This browser is not registered for the offline workspace.");
  }

  const workspaceEncryptionKey = await crypto.subtle.importKey(
    "raw",
    asArrayBuffer(decodeBase64Url(claims.workspaceKey)),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  monotonicExpiryByEmail.set(normalizedEmail, lease.deadline);
  await db.put("credentials", {
    ...record,
    lastObservedAt: Math.max(record.lastObservedAt ?? claims.iat * 1000, lease.trustedNow),
    grantExpiresAt: claims.exp * 1000,
  }, normalizedEmail);

  return {
    user: claims.user,
    branchId: claims.branchId,
    encryptionKey: workspaceEncryptionKey,
    expiresAt: lease.deadline,
  };
}

export async function verifyOfflineClock(email: string) {
  const normalizedEmail = normalizeEmail(email);
  const db = await database();
  const record = await db.get("credentials", normalizedEmail);
  if (!record) throw new Error("Offline authorization is missing.");
  const monotonicExpiry = monotonicExpiryByEmail.get(normalizedEmail);
  if (monotonicExpiry === undefined) {
    throw new Error("Offline authorization must be unlocked again before its expiry can be checked.");
  }
  const monotonicNow = performance.now();
  if (monotonicNow >= monotonicExpiry) {
    monotonicExpiryByEmail.delete(normalizedEmail);
    throw new Error("Offline authorization has expired. Connect and sign in again.");
  }
  if (typeof record.grantExpiresAt === "number") {
    const trustedNow = record.grantExpiresAt - (monotonicExpiry - monotonicNow);
    await db.put("credentials", {
      ...record,
      lastObservedAt: Math.max(record.lastObservedAt ?? 0, trustedNow),
    }, normalizedEmail);
  }
}
