import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { exportBranchBackupMock } = vi.hoisted(() => ({
  exportBranchBackupMock: vi.fn(),
}));

vi.mock("../../../src/lib/data-management-api.js", () => ({
  exportBranchBackup: exportBranchBackupMock,
}));

vi.mock("../../../src/state/auth-store.js", () => ({
  useAuthStore: (selector: (state: { accessToken: string; activeBranchId: string; user: { businessId: string } }) => unknown) =>
    selector({ accessToken: "test-token", activeBranchId: "branch-main", user: { businessId: "business-1" } }),
}));

import { BranchLocalBackupManager } from "../../../src/components/data-management/BranchLocalBackupManager.js";

describe("LocalBackupManager instant backup feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    exportBranchBackupMock.mockResolvedValue(new Blob(["encrypted-backup"]));
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:laundryangel-backup"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  });

  it("shows a success message after the instant local backup is created", async () => {
    render(<BranchLocalBackupManager />);

    fireEvent.click(screen.getByRole("button", { name: "↓ Create local backup" }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Encrypted backup download started.");
    });
    expect(exportBranchBackupMock).toHaveBeenCalledWith("branch-main", { accessToken: "test-token" });
  });

  it("stores local backup history under the active branch scope", async () => {
    render(<BranchLocalBackupManager />);

    fireEvent.click(screen.getByRole("button", { name: "↓ Create local backup" }));

    await waitFor(() => {
      expect(localStorage.getItem("laundryangel.localBranchBackupHistory.business-1.branch-main")).not.toBeNull();
    });
    expect(localStorage.getItem("laundryangel.localBranchBackupHistory.business-1")).toBeNull();
  });

  it("shows an error message when instant local backup creation fails", async () => {
    exportBranchBackupMock.mockRejectedValueOnce(new Error("Backup export failed."));
    render(<BranchLocalBackupManager />);

    fireEvent.click(screen.getByRole("button", { name: "↓ Create local backup" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Backup export failed.");
    });
  });
});
