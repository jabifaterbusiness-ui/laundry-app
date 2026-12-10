import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  exportBackup: vi.fn(),
}));

vi.mock("../../../src/lib/data-management-api.js", () => ({
  exportBackup: mocks.exportBackup,
}));

vi.mock("../../../src/state/auth-store.js", () => ({
  useAuthStore: (selector: (state: {
    accessToken: string;
    user: { id: string; businessId: string };
  }) => unknown) => selector({
    accessToken: "synthetic-access-token",
    user: { id: "synthetic-user", businessId: "synthetic-business" },
  }),
}));

import { LocalBackupManager } from "../../../src/components/data-management/LocalBackupManager.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.exportBackup.mockResolvedValue(new Blob(["synthetic encrypted backup"]));
  class TestURL extends URL {}
  Object.defineProperty(TestURL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:synthetic-local-backup"),
  });
  Object.defineProperty(TestURL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
  vi.stubGlobal("URL", TestURL);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("LocalBackupManager", () => {
  it("shows a visible success message with the created file and destination", async () => {
    render(<LocalBackupManager />);

    fireEvent.click(await screen.findByRole("button", { name: /create local backup/i }));

    const message = await screen.findByRole("status");
    expect(message).toHaveTextContent(/success — encrypted local backup/i);
    expect(message).toHaveTextContent(/LaundryAngel_Backup_.*\.laundry-backup/);
    expect(message).toHaveTextContent(/default Downloads folder/i);
    expect(mocks.exportBackup).toHaveBeenCalledWith({
      accessToken: "synthetic-access-token",
    });
  });

  it("shows a visible error message when local backup export fails", async () => {
    mocks.exportBackup.mockRejectedValueOnce(new Error("Synthetic export failure"));
    render(<LocalBackupManager />);

    fireEvent.click(await screen.findByRole("button", { name: /create local backup/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Backup failed: Synthetic export failure",
    );
  });
});
