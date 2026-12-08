import type { NextFunction, Request, Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "../../src/lib/logger.js";
import { AppError, errorHandler } from "../../src/middleware/error-handler.js";

describe("errorHandler credential safety", () => {
  afterEach(() => vi.restoreAllMocks());

  it("does not return or log arbitrary error messages, stacks, or request secrets", () => {
    const logError = vi.spyOn(logger, "error").mockImplementation(() => logger);
    const json = vi.fn();
    const response = {
      status: vi.fn().mockReturnThis(),
      json,
    } as unknown as Response;
    const error = new Error("request failed with password=plaintext-secret");

    errorHandler(
      error,
      { body: { password: "plaintext-secret" }, correlationId: "corr-safe-1" } as Request,
      response,
      vi.fn() as NextFunction,
    );

    expect(logError).toHaveBeenCalledWith(
      { errorType: "UnexpectedError", requestId: "corr-safe-1" },
      "Unhandled error",
    );
    expect(JSON.stringify(logError.mock.calls)).not.toContain("plaintext-secret");
    expect(response.status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({ error: { message: "Internal server error" } });
    expect(JSON.stringify(json.mock.calls)).not.toContain("plaintext-secret");
  });

  it("returns expected AppError details without logging credentials", () => {
    const logError = vi.spyOn(logger, "error").mockImplementation(() => logger);
    const json = vi.fn();
    const response = { status: vi.fn().mockReturnThis(), json } as unknown as Response;
    errorHandler(new AppError("Not allowed", 403), { correlationId: "corr-2" } as Request, response, vi.fn());
    expect(response.status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({ error: { message: "Not allowed" } });
    expect(logError).not.toHaveBeenCalled();
  });
});
