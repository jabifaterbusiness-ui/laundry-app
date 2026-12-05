import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../middleware/error-handler.js";
import { getPlatformConfig } from "../platform/platform-config.service.js";

export async function requireOfflineSyncEnabled(
  _req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const platformConfig = await getPlatformConfig();

  if (!platformConfig.offlineSyncEnabled) {
    throw new AppError(
      "Offline synchronization is currently disabled by the platform administrator.",
      503,
    );
  }

  next();
}
