import { describe, expect, it } from "vitest";
import {
  sanitizeHttpRequestLog,
  sanitizeHttpErrorLog,
  shouldCaptureRawBodyForUrl,
  shouldParseJsonBodyForUrl,
} from "../../src/lib/http-request-logger.js";

describe("sanitizeHttpRequestLog", () => {
  it("omits credential headers, query fields, and unapproved request fields", () => {
    const result = sanitizeHttpRequestLog({
      id: "request-1",
      method: "POST",
      url: "/auth/reset-password?resetToken=reset-secret&next=%2Flogin",
      headers: {
        host: "api.example.test",
        "content-type": "application/json",
        authorization: "Bearer access-secret",
        cookie: "session=secret",
        "x-backup-password": "backup-secret",
      },
      remoteAddress: "127.0.0.1",
      body: { password: "request-password" },
      query: { token: "reset-secret" },
    } as Parameters<typeof sanitizeHttpRequestLog>[0] & Record<string, unknown>);

    expect(result).toEqual({
      id: "request-1",
      method: "POST",
      url: "/auth/reset-password?resetToken=%5BRedacted%5D&next=%2Flogin",
      headers: {
        host: "api.example.test",
        "content-type": "application/json",
      },
      remoteAddress: "127.0.0.1",
    });
    expect(JSON.stringify(result)).not.toMatch(
      /access-secret|session=secret|backup-secret|request-password|reset-secret/i,
    );
  });

  it("preserves ordinary query parameters and redacts credential-like parameters", () => {
    expect(
      sanitizeHttpRequestLog({
        url: "/search?q=orders&api_key=secret",
      }),
    ).toMatchObject({ url: "/search?q=orders&api_key=%5BRedacted%5D" });
  });

  it("normalizes sensitive query names by lowercasing and removing punctuation", () => {
    const result = sanitizeHttpRequestLog({
      url: "/search?q=orders&api.key=api-secret&API_Key=api-key-secret&access-token=access-secret&access%2Dtoken=encoded%2Fsecret&client_secret=client-secret&PaSs.WoRd=password-secret&ReFrEsH_Tok.en=refresh-secret#results",
    });

    expect(result.url).toContain("q=orders");
    expect(result.url).toContain("api.key=%5BRedacted%5D");
    expect(result.url).toContain("API_Key=%5BRedacted%5D");
    expect(result.url).toContain("access-token=%5BRedacted%5D");
    expect(result.url).toContain("client_secret=%5BRedacted%5D");
    expect(result.url).toContain("PaSs.WoRd=%5BRedacted%5D");
    expect(result.url).toContain("ReFrEsH_Tok.en=%5BRedacted%5D");
    expect(result.url).toContain("#results");
    expect(result.url).not.toMatch(/api-secret|api-key-secret|access-secret|encoded%2Fsecret|client-secret|password-secret|refresh-secret/);
  });

  it("keeps only bounded, safe host, user-agent, and content-type values", () => {
    const safe = sanitizeHttpRequestLog({
      headers: {
        host: "api.example.test:443",
        "user-agent": "Mozilla/5.0 (compatible; LA test)",
        "content-type": "application/json; charset=utf-8",
        "content-length": "128",
        authorization: "Bearer access-secret",
        cookie: "session=cookie-secret",
        "x-backup-password": "backup-secret",
      },
    });
    expect(safe.headers).toEqual({
      host: "api.example.test:443",
      "user-agent": "Mozilla/5.0 (compatible; LA test)",
      "content-type": "application/json; charset=utf-8",
      "content-length": "128",
    });

    const unsafe = sanitizeHttpRequestLog({
      headers: {
        host: "h".repeat(256),
        "user-agent": `Mozilla/${"x".repeat(300)}`,
        "content-type": "application/json; token=content-secret",
        "content-length": "999999999999999999",
      },
    });
    expect(unsafe.headers).toEqual({});
    expect(JSON.stringify(unsafe)).not.toMatch(/password=|content-secret/);

    const credentialLike = sanitizeHttpRequestLog({
      headers: {
        host: "password=host-secret",
        "user-agent": "Bearer user-agent-secret",
        "content-type": "application/json; password=content-type-secret",
      },
    });
    expect(credentialLike.headers).toEqual({});
    expect(JSON.stringify(credentialLike)).not.toMatch(/host-secret|user-agent-secret|content-type-secret/);
  });
});

describe("shouldCaptureRawBodyForUrl", () => {
  it("matches webhook pathnames and ignores query-string values", () => {
    expect(shouldCaptureRawBodyForUrl("/api/v1/webhooks/paystack")).toBe(true);
    expect(shouldCaptureRawBodyForUrl("/api/v1/webhooks/paystack?source=test")).toBe(true);
    expect(shouldCaptureRawBodyForUrl("/API/V1/WEBHOOKS/Paystack?source=test")).toBe(true);
    expect(shouldCaptureRawBodyForUrl("/api/v1/whatsapp/webhook")).toBe(true);
    expect(shouldCaptureRawBodyForUrl("/api/v1/whatsapp/webhook?source=test")).toBe(true);
    expect(shouldCaptureRawBodyForUrl("/api/v1/auth/login?next=/webhooks/paystack")).toBe(false);
    expect(shouldCaptureRawBodyForUrl("/api/v1/auth/login")).toBe(false);
    expect(shouldCaptureRawBodyForUrl("/api/v1/business-registration")).toBe(false);
    expect(shouldCaptureRawBodyForUrl(undefined)).toBe(false);
  });
});

describe("shouldParseJsonBodyForUrl", () => {
  it("leaves binary backup uploads to the branch restore route handler", () => {
    expect(shouldParseJsonBodyForUrl("/api/v1/branches/branch-123/backup/restore")).toBe(false);
    expect(shouldParseJsonBodyForUrl("/api/v1/migrations/backup/restore")).toBe(false);
    expect(shouldParseJsonBodyForUrl("/api/v1/branches/branch-123/backup/export")).toBe(true);
    expect(shouldParseJsonBodyForUrl("/api/v1/branches/branch-123")).toBe(true);
  });
});

describe("sanitizeHttpErrorLog", () => {
  it("retains only a safe classification", () => {
    expect(sanitizeHttpErrorLog(new Error("password=raw-secret"))).toEqual({ type: "Error" });
    expect(sanitizeHttpErrorLog("token=raw-secret")).toEqual({ type: "NonErrorThrow" });
    expect(JSON.stringify(sanitizeHttpErrorLog(new Error("password=raw-secret")))).not.toContain("raw-secret");
  });
});
