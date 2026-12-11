import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LocalBackupManager } from "../../../src/components/data-management/LocalBackupManager.js";
import { exportBackup } from "../../../src/lib/data-management-api.js";

vi.mock("../../../src/lib/data-management-api.js", () => ({
  exportBackup: vi.fn(),
}));

vi.mock("../../../src/state/auth-store.js", () => ({
  useAuthStore: (selector: (state: {
    accessToken: string;
    user: { id: string; businessId: string };
  }) => unknown) => selector({
    accessToken: "test-access-token",
    user: { id: "user-1", businessId: "business-1" },
  }),
}));

describe("LocalBackupManager instant backup feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:laundryangel-backup"),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  it("shows a success status after the encrypted backup download starts", async () => {
    vi.mocked(exportBackup).mockResolvedValue(new Blob(["encrypted-backup"]));

    render(<LocalBackupManager />);

    fireEvent.click(screen.getByRole("button", { name: /create local backup/i }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Encrypted backup download started.",
    );
    expect(exportBackup).toHaveBeenCalledWith({
      accessToken: "test-access-token",
    });
  });

  it("shows an error alert when the backup export fails", async () => {
    vi.mocked(exportBackup).mockRejectedValue(new Error("Backup export failed"));

    render(<LocalBackupManager />);

    fireEvent.click(screen.getByRole("button", { name: /create local backup/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Backup export failed",
    );
  });
});
