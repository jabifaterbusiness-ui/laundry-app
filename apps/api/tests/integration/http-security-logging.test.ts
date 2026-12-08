import express from "express";
import pino from "pino";
import request from "supertest";
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  createHttpRequestLogger,
  createJsonBodyParser,
} from "../../src/lib/http-request-logger.js";
import { requestContext } from "../../src/middleware/request-context.js";
import { errorHandler } from "../../src/middleware/error-handler.js";

describe("configured HTTP request middleware", () => {
  it("logs safe request metadata while withholding credentials, bodies, and sensitive query values", async () => {
    const logLines: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        logLines.push(String(chunk));
        callback();
      },
    });
    const testLogger = pino({ base: null, timestamp: false }, destination);
    const app = express();
    app.use(requestContext);
    app.use(createHttpRequestLogger({ autoLogging: true, logger: testLogger }));
    app.use(createJsonBodyParser());
    app.post("/api/v1/auth/login", (_req, res) => res.status(200).json({ ok: true }));
    app.get("/api/v1/test-error", (_req, _res, next) => next(new Error("token=thrown-error-secret")));
    app.use(errorHandler);

    const response = await request(app)
      .post("/api/v1/auth/login?continue=%2Fhome&access_token=query-secret")
      .set("Authorization", "Bearer header-secret")
      .set("Cookie", "session=cookie-secret")
      .set("X-Backup-Password", "backup-header-secret")
      .set("User-Agent", "security-test-agent")
      .send({ password: "body-password-secret", refreshToken: "body-token-secret" });

    expect(response.status).toBe(200);
    expect(response.headers["x-request-id"]).toBeTruthy();
    expect(response.headers["x-request-id"]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    const firstLog = JSON.parse(logLines[0]!);
    expect(firstLog.req.id).toBe(response.headers["x-request-id"]);
    const serializedLog = logLines.join("");
    expect(serializedLog).toContain("security-test-agent");
    expect(serializedLog).toContain("POST");
    expect(serializedLog).toContain("/api/v1/auth/login");
    expect(serializedLog).toContain("%5BRedacted%5D");
    expect(serializedLog).not.toMatch(/header-secret|cookie-secret|backup-header-secret|body-password-secret|body-token-secret|query-secret/);
    expect(serializedLog).not.toContain("authorization");
    expect(serializedLog).not.toContain("cookie");

    const validId = "123e4567-e89b-42d3-a456-426614174000";
    const errorResponse = await request(app)
      .get("/api/v1/test-error?session=private-session-secret")
      .set("X-Request-Id", validId);
    const allLogs = logLines.join("");
    const errorLog = JSON.parse(logLines.at(-1)!);
    expect(errorResponse.headers["x-request-id"]).toBe(validId);
    expect(errorLog.req.id).toBe(validId);
    expect(allLogs).toContain('"err":{"type":"Error"}');
    expect(allLogs).not.toMatch(/thrown-error-secret|private-session-secret/);

    const untrustedId = "password=must-not-be-logged";
    const untrustedResponse = await request(app)
      .get("/api/v1/test-error")
      .set("X-Request-Id", untrustedId);
    const untrustedLog = JSON.parse(logLines.at(-1)!);
    expect(untrustedResponse.headers["x-request-id"]).not.toBe(untrustedId);
    expect(untrustedResponse.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/i);
    expect(untrustedLog.req.id).toBe(untrustedResponse.headers["x-request-id"]);
    expect(JSON.stringify(untrustedLog)).not.toContain(untrustedId);
  });

  it("correlates and safely logs malformed JSON without exposing credentials or body", async () => {
    const logLines: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        logLines.push(String(chunk));
        callback();
      },
    });
    const testLogger = pino({ base: null, timestamp: false }, destination);
    const app = express();
    app.use(requestContext);
    app.use(createHttpRequestLogger({ autoLogging: true, logger: testLogger }));
    app.use(createJsonBodyParser());
    app.post("/api/v1/auth/login", (_req, res) => res.status(200).json({ ok: true }));
    app.use(errorHandler);

    const secrets = [
      "malformed-password-secret",
      "malformed-token-secret",
      "malformed-authorization-secret",
    ];
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Authorization", `Bearer ${secrets[2]}`)
      .set("Content-Type", "application/json")
      .send(`{"password":"${secrets[0]}","refreshToken":"${secrets[1]}"`);

    expect(response.status).toBe(500);
    expect(response.headers["x-request-id"]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(response.body).toEqual({ error: { message: "Internal server error" } });
    const logs = logLines.join("");
    const requestLog = JSON.parse(logLines.at(-1)!);
    expect(requestLog.req.id).toBe(response.headers["x-request-id"]);
    expect(logs).not.toMatch(new RegExp(secrets.join("|")));
    expect(logs).not.toContain("refreshToken");
    expect(logs).not.toContain('"password"');
  });

  it("preserves the exact JSON bytes on webhook paths and does not retain other bodies", async () => {
    const app = express();
    app.use(createJsonBodyParser());
    app.post("/api/v1/webhooks/paystack", (req, res) => {
      res.json({ raw: req.rawBody?.toString("base64") ?? null });
    });
    app.post("/api/v1/whatsapp/webhook", (req, res) => {
      res.json({ raw: req.rawBody?.toString("base64") ?? null });
    });
    app.post("/api/v1/auth/login", (req, res) => {
      res.json({ hasRawBody: Boolean(req.rawBody) });
    });
    const original = Buffer.from('{ "event" : "charge.success", "data": {"id": 17} }', "utf8");

    const webhookResponse = await request(app)
      .post("/api/v1/webhooks/paystack")
      .set("Content-Type", "application/json")
      .send(original.toString("utf8"));
    expect(Buffer.from(webhookResponse.body.raw, "base64")).toEqual(original);

    const whatsappResponse = await request(app)
      .post("/api/v1/whatsapp/webhook")
      .set("Content-Type", "application/json")
      .send(original.toString("utf8"));
    expect(Buffer.from(whatsappResponse.body.raw, "base64")).toEqual(original);

    const loginResponse = await request(app)
      .post("/api/v1/auth/login")
      .send({ password: "not-retained" });
    expect(loginResponse.body).toEqual({ hasRawBody: false });
  });

  it("leaves migration analysis and logo uploads unread by JSON parsing, including query strings", async () => {
    const app = express();
    app.use(createJsonBodyParser());
    for (const path of [
      "/api/v1/migrations/jobs/analyze",
      "/api/v1/migrations/jobs/analyze?source=legacy",
      "/api/v1/migrations/backup/restore",
      "/api/v1/migrations/backup/restore?source=legacy",
      "/api/v1/businesses/logo",
      "/api/v1/businesses/logo?upload=1",
    ]) {
      app.post(path.split("?")[0]!, async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        res.json({ parsed: req.body ?? null, raw: Buffer.concat(chunks).toString("utf8") });
      });
    }

    for (const path of [
      "/api/v1/migrations/jobs/analyze",
      "/api/v1/migrations/jobs/analyze?source=legacy",
      "/api/v1/migrations/backup/restore",
      "/api/v1/migrations/backup/restore?source=legacy",
      "/api/v1/businesses/logo",
      "/api/v1/businesses/logo?upload=1",
    ]) {
      const body = '{"upload":"raw-body"}';
      const response = await request(app)
        .post(path)
        .set("Content-Type", "application/json")
        .send(body);
      expect(response.body).toEqual({ parsed: {}, raw: body });
    }
  });
});
