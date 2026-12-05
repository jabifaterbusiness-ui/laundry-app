import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/modules/platform/platform-config.service.js", () => ({
  getPlatformConfig: vi.fn(),
}));

import { getPlatformConfig } from "../../src/modules/platform/platform-config.service.js";
import { requireOfflineSyncEnabled } from "../../src/modules/sync/offline-sync.middleware.js";

const getPlatformConfigMock = vi.mocked(getPlatformConfig);

describe("requireOfflineSyncEnabled", () => {
  const req = {} as Request;
  const res = {} as Response;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows the request when platform offline sync is enabled", async () => {
    getPlatformConfigMock.mockResolvedValue({
      offlineSyncEnabled: true,
    } as never);

    const next = vi.fn() as unknown as NextFunction;

    await requireOfflineSyncEnabled(req, res, next);

    expect(getPlatformConfigMock).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
  });

  it("rejects the request with 503 when platform offline sync is disabled", async () => {
    getPlatformConfigMock.mockResolvedValue({
      offlineSyncEnabled: false,
    } as never);

    const next = vi.fn() as unknown as NextFunction;

    await expect(
      requireOfflineSyncEnabled(req, res, next),
    ).rejects.toMatchObject({
      message:
        "Offline synchronization is currently disabled by the platform administrator.",
      statusCode: 503,
    });

    expect(getPlatformConfigMock).toHaveBeenCalledOnce();
    expect(next).not.toHaveBeenCalled();
  });
});
