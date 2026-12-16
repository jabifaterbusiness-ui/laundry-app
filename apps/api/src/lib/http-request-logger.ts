import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import express from "express";
import { pinoHttp } from "pino-http";
import { config } from "../config/index.js";
import { logger } from "./logger.js";

type SerializedRequest = {
  id?: string | number;
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  remoteAddress?: string;
  remotePort?: number;
};

const SAFE_HEADERS = ["host", "content-type", "content-length", "user-agent"] as const;
const SENSITIVE_QUERY_PARAMETER =
  /(?:password|passwd|passcode|token|secret|auth|credential|cookie|session|apikey|signature|privatekey|bearer|code)/;
const CREDENTIAL_LIKE_VALUE =
  /(?:bearer\s+\S+|(?:password|passwd|passcode|token|secret|auth|credential|cookie|session|api[._-]?key|signature|private[._-]?key)\s*[:=])/i;
const HEADER_MAX_LENGTHS = {
  host: 255,
  "content-type": 128,
  "content-length": 12,
  "user-agent": 256,
} as const;

function safeHeaderValue(name: (typeof SAFE_HEADERS)[number], value: string | string[]) {
  if (Array.isArray(value)) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > HEADER_MAX_LENGTHS[name] || CREDENTIAL_LIKE_VALUE.test(trimmed)) {
    return undefined;
  }

  if (name === "host") {
    return /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(trimmed) ? trimmed : undefined;
  }
  if (name === "content-length") {
    return /^\d{1,10}$/.test(trimmed) ? trimmed : undefined;
  }
  if (name === "content-type") {
    // Keep the media type and an optional charset; omit arbitrary parameters.
    const match = /^([a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+)(?:\s*;\s*charset\s*=\s*([a-z0-9._-]+))?$/i.exec(trimmed);
    return match ? `${match[1]}${match[2] ? `; charset=${match[2]}` : ""}` : undefined;
  }

  return /^[\x20-\x7e]+$/.test(trimmed) ? trimmed : undefined;
}

function normalizeQueryParameterName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function requestPathname(url: string | undefined) {
  if (!url) return undefined;
  try {
    return new URL(url, "http://localhost").pathname;
  } catch {
    return url.split(/[?#]/, 1)[0];
  }
}

function redactSensitiveQueryParameters(url: string | undefined) {
  if (!url) return url;

  const hashIndex = url.indexOf("#");
  const fragment = hashIndex >= 0 ? url.slice(hashIndex) : "";
  const withoutFragment = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const queryIndex = withoutFragment.indexOf("?");

  if (queryIndex < 0) return url;

  const pathname = withoutFragment.slice(0, queryIndex);
  const params = new URLSearchParams(withoutFragment.slice(queryIndex + 1));
  let redacted = false;

  for (const key of params.keys()) {
    if (SENSITIVE_QUERY_PARAMETER.test(normalizeQueryParameterName(key))) {
      params.set(key, "[Redacted]");
      redacted = true;
    }
  }

  return redacted ? `${pathname}?${params.toString()}${fragment}` : url;
}

/** Keep useful request diagnostics while omitting headers and fields that can carry credentials. */
export function sanitizeHttpRequestLog(request: SerializedRequest) {
  const headers = Object.fromEntries(
    SAFE_HEADERS.flatMap((name) => {
      const value = request.headers?.[name];
      if (value === undefined) return [];
      const safeValue = safeHeaderValue(name, value);
      return safeValue === undefined ? [] : [[name, safeValue]];
    }),
  );

  return {
    ...(request.id !== undefined ? { id: request.id } : {}),
    ...(request.method ? { method: request.method } : {}),
    ...(request.url ? { url: redactSensitiveQueryParameters(request.url) } : {}),
    headers,
    ...(request.remoteAddress ? { remoteAddress: request.remoteAddress } : {}),
    ...(request.remotePort !== undefined ? { remotePort: request.remotePort } : {}),
  };
}

/** pino-http can log an error independently of the Express error handler. */
export function sanitizeHttpErrorLog(error: unknown) {
  if (error instanceof Error) {
    return { type: error.constructor === Error ? "Error" : "TypedError" };
  }
  // pino-http may pass the result of pino's standard Error serializer here.
  if (error !== null && typeof error === "object" && typeof (error as { type?: unknown }).type === "string") {
    return { type: (error as { type: string }).type === "Error" ? "Error" : "TypedError" };
  }
  return { type: "NonErrorThrow" };
}

export function shouldCaptureRawBodyForUrl(url: string | undefined) {
  const pathname = requestPathname(url);
  return Boolean(pathname && /(?:^|\/)webhooks\/|(?:^|\/)whatsapp\/webhook$/i.test(pathname));
}

export function createHttpRequestLogger(options: { autoLogging?: boolean; logger?: typeof logger } = {}) {
  return pinoHttp({
    logger: options.logger ?? logger,
    autoLogging: options.autoLogging ?? !config.isTest,
    genReqId: (req) =>
      (req as IncomingMessage & { correlationId?: string }).correlationId ?? randomUUID(),
    serializers: { req: sanitizeHttpRequestLog, err: sanitizeHttpErrorLog },
  });
}

const JSON_BODY_PARSER_EXCLUDED_PATHS = new Set([
  "/api/v1/migrations/jobs/analyze",
  "/api/v1/migrations/backup/restore",
  "/api/v1/businesses/logo",
]);

export function shouldParseJsonBodyForUrl(url: string | undefined) {
  const pathname = requestPathname(url) ?? "";
  const isBranchBackupRestore = /^\\/api\\/v1\\/branches\\/[^/]+\\/backup\\/restore$/.test(pathname);
  return !JSON_BODY_PARSER_EXCLUDED_PATHS.has(pathname) && !isBranchBackupRestore;
}

export function createJsonBodyParser() {
  return express.json({
    limit: "2mb",
    verify: (req, _res, buffer) => {
      if (shouldCaptureRawBodyForUrl(req.url)) {
        (req as typeof req & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      }
    },
    // Large migration and logo uploads are parsed by their route handlers.
    type: (req) => shouldParseJsonBodyForUrl(req.url),
  });
}
