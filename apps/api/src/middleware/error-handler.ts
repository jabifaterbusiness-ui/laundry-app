import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { logger } from "../lib/logger.js";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode = 400, isOperational = true) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, this.constructor);
  }
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { message: "Route not found" } });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    res.status(422).json({
      error: { message: "Validation failed", details: err.flatten() },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: { message: err.message } });
    return;
  }

  // Error messages and stacks can contain request values. Keep diagnostics to
  // a stable marker instead of serializing arbitrary error objects.
  const errorType = err instanceof Error
    ? err.constructor === Error ? "UnexpectedError" : "UnexpectedTypedError"
    : "UnexpectedNonErrorThrow";
  logger.error(
    {
      errorType,
      requestId: req.correlationId ?? "unavailable",
      ...(process.env.NODE_ENV === "test" && err instanceof Error
        ? { testDiagnosticMessage: err.message }
        : {}),
    },
    "Unhandled error",
  );
  res.status(500).json({
    error: {
      message: "Internal server error",
    },
  });
}
