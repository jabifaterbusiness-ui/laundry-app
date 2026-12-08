import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    auditLog: {
      create: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock("../../src/lib/logger.js", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { prisma } from "../../src/lib/prisma.js";
import { logger } from "../../src/lib/logger.js";
import { recordAuditEvent, sanitizeAuditMetadata } from "../../src/lib/audit.js";

const create = vi.mocked(prisma.auditLog.create);
const findUser = vi.mocked(prisma.user.findUnique);

beforeEach(() => {
  vi.clearAllMocks();
  findUser.mockResolvedValue({ fullName: "Test User" } as never);
});

describe("sanitizeAuditMetadata", () => {
  it("removes credential-bearing keys at the top level", () => {
    const result = sanitizeAuditMetadata({
      password: "hunter2",
      passwordHash: "hash",
      passwd: "pass",
      passcode: "code",
      accessToken: "access",
      refreshToken: "refresh",
      tokenHash: "token-hash",
      credential: "credential",
      credentials: "credentials",
      secret: "secret",
      clientSecret: "client-secret",
      authorization: "authorization",
      cookie: "cookie",
      session: "session",
      apiKey: "api-key",
      privateKey: "private-key",
      note: "ordinary metadata",
    });

    expect(result).toEqual({ note: "ordinary metadata" });
  });

  it("recursively removes credential keys from nested objects and arrays", () => {
    const result = sanitizeAuditMetadata({
      user: {
        email: "a@example.com",
        passwordHash: "abc123",
        preferences: [{ session: "session-secret", locale: "en" }],
      },
      items: [[{ refreshToken: "raw-secret", label: "primary" }]],
    });

    expect(result).toEqual({
      user: { email: "a@example.com", preferences: [{ locale: "en" }] },
      items: [[{ label: "primary" }]],
    });
  });

  it("normalizes case and punctuation for credential keys", () => {
    expect(sanitizeAuditMetadata({
      API_Key: "api-secret",
      "Client-Secret": "client-secret",
      CREDENTIALS: { Cookie: "session=secret", keep: "safe" },
      items: [{ "Password-Reset-Token": "reset-secret", value: "safe" }],
      deeplyNested: [[{
        safe: "visible",
        children: [{ "X-Client.Secret": "deep-secret", keep: "also visible" }],
      }]],
      note: "ordinary text remains",
    })).toEqual({
      items: [{ value: "safe" }],
      deeplyNested: [[{
        safe: "visible",
        children: [{ keep: "also visible" }],
      }]],
      note: "ordinary text remains",
    });
  });

  it("preserves descriptive keys and unrelated metadata", () => {
    expect(sanitizeAuditMetadata({
      tokenType: "Bearer",
      sessionType: "staff",
      secretary: "office contact",
      apiKeyRotationState: "scheduled",
      orderId: "order-1",
      amount: 42,
    })).toEqual({
      tokenType: "Bearer",
      sessionType: "staff",
      secretary: "office contact",
      apiKeyRotationState: "scheduled",
      orderId: "order-1",
      amount: 42,
    });
  });
});

describe("recordAuditEvent", () => {
  it("creates an audit log row with the expected shape", async () => {
    create.mockResolvedValue({} as never);

    await recordAuditEvent({
      action: "user.login",
      entityType: "User",
      entityId: "user-1",
      businessId: "biz-1",
      branchId: null,
      actorUserId: "user-1",
      correlationId: "corr-1",
      metadata: { note: "ok" },
    });

    expect(findUser).toHaveBeenCalledWith({
      where: { id: "user-1" },
      select: { fullName: true },
    });
    expect(create).toHaveBeenCalledOnce();
    const call = create.mock.calls[0]![0];
    expect(call.data).toMatchObject({
      action: "user.login",
      entityType: "User",
      entityId: "user-1",
      businessId: "biz-1",
      branchId: null,
      actorUserId: "user-1",
      correlationId: "corr-1",
      metadata: { note: "ok", authorizedBy: "Test User", reference: "Test User" },
    });
  });

  it("keeps an external payment reference while recording the authenticated authorizer", async () => {
    create.mockResolvedValue({} as never);

    await recordAuditEvent({
      action: "payment.created",
      entityType: "Payment",
      actorUserId: "user-1",
      metadata: { reference: "BANK-TRANSFER-123" },
    });

    expect(create.mock.calls[0]![0].data.metadata).toEqual({
      reference: "BANK-TRANSFER-123",
      authorizedBy: "Test User",
    });
  });

  it("never persists secrets even if a caller accidentally includes them", async () => {
    create.mockResolvedValue({} as never);

    await recordAuditEvent({
      action: "user.login",
      entityType: "User",
      metadata: {
        password: "hunter2",
        refreshToken: "raw-secret",
        nested: [{ "API-Key": "api-secret", note: "ok" }],
      },
    });

    const call = create.mock.calls[0]![0];
    expect(call.data.metadata).toEqual({ nested: [{ note: "ok" }] });
  });

  it("swallows and logs a database failure instead of throwing", async () => {
    create.mockRejectedValue(new Error("db unavailable"));

    await expect(
      recordAuditEvent({ action: "user.login", entityType: "User" }),
    ).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledOnce();
  });

  it("does not log raw error messages, stacks, causes, or nested properties", async () => {
    const error = new Error("password=message-secret", {
      cause: new Error("token=cause-secret"),
    }) as Error & { providerResponse?: unknown };
    error.stack = "authorization: Bearer stack-secret";
    error.providerResponse = { request: { apiKey: "nested-secret" } };
    create.mockRejectedValue(error);

    await recordAuditEvent({
      action: "user.login",
      entityType: "User",
      correlationId: "123e4567-e89b-42d3-a456-426614174000",
    });

    const serializedLogs = JSON.stringify(vi.mocked(logger.error).mock.calls);
    expect(serializedLogs).not.toMatch(/message-secret|cause-secret|stack-secret|nested-secret/);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({
      errorType: "Error",
      action: "user.login",
      entityType: "User",
      correlationId: "123e4567-e89b-42d3-a456-426614174000",
    }), "Failed to write audit log entry");
  });
});
