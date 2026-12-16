import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { DataManagementPage } from "./DataManagementPage.js";
import { exportBackup, restoreBackup } from "../lib/data-management-api.js";
import { ApiError } from "../lib/api-client.js";

vi.mock("../lib/data-management-api.js", () => ({
  analyzeMigration: vi.fn(),
  exportBackup: vi.fn(),
  importMigrationJob: vi.fn(),
  restoreBackup: vi.fn(),
}));

const mockUser = {
  id: "owner-1",
  businessId: "business-1",
  securityRole: "BUSINESS_OWNER",
  permissions: ["migrations.view", "migrations.manage", "backups.restore"],
};

vi.mock("../state/auth-store.js", () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({ user: mockUser, accessToken: "access-token" }),
}));

vi.mock("../components/auth/SensitiveAuthorizationProvider.js", () => ({
  useSensitiveAuthorization: () => ({
    requestSensitiveAuthorization: vi.fn().mockResolvedValue("sensitive-token"),
  }),
}));

const mockedExport = vi.mocked(exportBackup);
const mockedRestore = vi.mocked(restoreBackup);

function renderPage() {
  return render(<MemoryRouter><DataManagementPage /></MemoryRouter>);
}

function createBackupFile(contents: string, name: string): File {
  const file = new File([contents], name);
  vi.spyOn(file, "slice").mockImplementation((start = 0, end = file.size) => ({
    arrayBuffer: async () =>
      new TextEncoder().encode(contents.slice(start, end)).buffer,
  } as Blob));
  return file;
}

async function openRestorePanel() {
  fireEvent.click(screen.getByRole("button", { name: /Restore encrypted backup/ }));
  await screen.findByLabelText("Choose encrypted backup");
}

describe("DataManagementPage backup workflows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn().mockReturnValue("blob:test-backup"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not expose business-wide backup tools to branch managers", async () => {
    mockUser.securityRole = "BRANCH_MANAGER";
    mockUser.permissions = [
      "migrations.view",
      "migrations.manage",
      "backups.restore",
      "backups.history.view",
      "backups.connections.view",
    ];

    renderPage();

    expect(screen.queryByRole("button", { name: /Create local backup/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Instant Local Backup/ })).not.toBeInTheDocument();
    expect(mockedExport).not.toHaveBeenCalled();

    mockUser.securityRole = "BUSINESS_OWNER";
    mockUser.permissions = ["migrations.view", "migrations.manage", "backups.restore"];
  });

  it("creates a local encrypted backup using the current access token", async () => {
    mockedExport.mockRejectedValueOnce(new Error("Backup export failed"));

    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /Create local backup/ }));

    await waitFor(() => {
      expect(mockedExport).toHaveBeenCalledWith({ accessToken: "access-token" });
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("Backup export failed");
  });

  it("downloads the encrypted local backup without asking for an export password", async () => {
    mockedExport.mockResolvedValueOnce(new Blob(["encrypted-backup"]));

    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn().mockReturnValue("blob:test-backup"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    renderPage();

    expect(screen.queryByPlaceholderText(/backup password/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/reason for exporting/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Create local backup/ }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Encrypted backup download started",
    );
    expect(mockedExport).toHaveBeenCalledWith({ accessToken: "access-token" });
    expect(clickSpy).toHaveBeenCalled();
  });

  it("clears both restore credentials after a failed legacy restore and redacts them from API errors", async () => {
    mockedRestore.mockRejectedValueOnce(
      new ApiError(
        "Restore failed: restore-secret-123 business-secret-456",
        400,
      ),
    );

    renderPage();
    await openRestorePanel();

    fireEvent.change(screen.getByLabelText("Choose encrypted backup"), {
      target: { files: [createBackupFile("LAUNDRYBKlegacy-payload", "legacy.laundry-backup")] },
    });

    const legacyPassword = await screen.findByPlaceholderText("At least 5 characters");
    const businessPassword = screen.getByLabelText(/Business restoration password/);
    const reason = screen.getByPlaceholderText("Explain why this backup is being restored...");

    fireEvent.change(legacyPassword, { target: { value: "restore-secret-123" } });
    fireEvent.change(businessPassword, { target: { value: "business-secret-456" } });
    fireEvent.change(reason, { target: { value: "Disaster recovery exercise" } });

    fireEvent.click(screen.getByRole("button", { name: "Restore backup" }));

    await waitFor(() => expect(mockedRestore).toHaveBeenCalledWith(
      expect.any(File),
      "restore-secret-123",
      "business-secret-456",
      "Disaster recovery exercise",
      { accessToken: "access-token", sensitiveAuthorization: "sensitive-token" },
    ));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Restore failed: [redacted] [redacted]",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("restore-secret-123");
    expect(screen.getByRole("alert")).not.toHaveTextContent("business-secret-456");
    expect(legacyPassword).toHaveValue("");
    expect(businessPassword).toHaveValue("");
  });

  it("restores a current LABK1 backup without requesting the legacy backup password", async () => {
    mockedRestore.mockResolvedValueOnce({
      created: 1,
      updated: 0,
      mapped: 0,
      skippedUsers: 0,
    } as never);

    renderPage();
    await openRestorePanel();

    fireEvent.change(screen.getByLabelText("Choose encrypted backup"), {
      target: { files: [createBackupFile("LABK1current-payload", "current.laundry-backup")] },
    });

    expect(await screen.findByText(/current encrypted backup/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("At least 5 characters")).not.toBeInTheDocument();

    const businessPassword = screen.getByLabelText(/Business restoration password/);
    fireEvent.change(businessPassword, { target: { value: "business-secret-789" } });
    fireEvent.change(
      screen.getByPlaceholderText("Explain why this backup is being restored..."),
      { target: { value: "Restore verified business data" } },
    );

    fireEvent.click(screen.getByRole("button", { name: "Restore backup" }));

    await waitFor(() => expect(mockedRestore).toHaveBeenCalledWith(
      expect.any(File),
      "",
      "business-secret-789",
      "Restore verified business data",
      { accessToken: "access-token", sensitiveAuthorization: "sensitive-token" },
    ));

    expect(await screen.findByText(/Restore completed: 1 records created/)).toBeInTheDocument();
    expect(businessPassword).toHaveValue("");
  });

  it("uses new-password autocomplete for restore credentials", async () => {
    renderPage();
    await openRestorePanel();

    expect(screen.getByLabelText(/Business restoration password/))
      .toHaveAttribute("autocomplete", "new-password");

    fireEvent.change(screen.getByLabelText("Choose encrypted backup"), {
      target: { files: [createBackupFile("LAUNDRYBKlegacy-payload", "legacy.laundry-backup")] },
    });

    expect(await screen.findByPlaceholderText("At least 5 characters"))
      .toHaveAttribute("autocomplete", "new-password");
  });
});
