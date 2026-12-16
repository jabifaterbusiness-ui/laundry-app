import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter } from "react-router-dom";
import { AppShell } from "../../../src/components/layout/AppShell.js";
import { SensitiveAuthorizationProvider } from "../../../src/components/auth/SensitiveAuthorizationProvider.js";
import { useAuthStore } from "../../../src/state/auth-store.js";
import { CLOUD_BACKUP_NOTIFICATION_EVENT } from "../../../src/lib/cloud-backup-notifications.js";

beforeEach(() => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  useAuthStore.setState({
    user: {
      id: "user-1",
      email: "test@example.com",
      fullName: "Test User",
      role: "STAFF",
      businessId: "business-1",
      branches: [{ id: "branch-1", name: "Main Branch", isActive: true }],
      permissions: [
        "customers.view",
        "orders.view",
        "invoices.view",
        "payments.view",
        "services.view",
      ],
    },
    accessToken: "test-token",
    refreshToken: "refresh-token",
    activeBranchId: "branch-1",
    offlineMode: false,
  });
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.removeItem("laundry-app:sos-workspaces:business-1:user-1:branch-1");
  vi.restoreAllMocks();
});

function renderShell(initialEntry = "/") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SensitiveAuthorizationProvider>
          <AppShell>
            <div>
              <span>Current page content</span>
              <Link to="/orders">Open orders page</Link>
            </div>
          </AppShell>
        </SensitiveAuthorizationProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockAppFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);

    if (url.includes("/inbox")) {
      return new Response(
        JSON.stringify({ messages: [], unreadCount: 0 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/auth/logout")) {
      return new Response(null, { status: 204 });
    }

    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

describe("AppShell", () => {
  it("renders global search and the authenticated navigation", () => {
    renderShell();

    expect(
      screen.getByRole("combobox", { name: /global search/i }),
    ).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Customers" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Drop-offs / Received Orders" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Drop-offs / Orders" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Invoices & Receipts" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Payments" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Services & Price List" }),
    ).toBeInTheDocument();
  });


  it("lets a user switch only between their active branch memberships", () => {
    useAuthStore.setState({
      user: {
        id: "user-1",
        email: "test@example.com",
        fullName: "Test User",
        role: "STAFF",
        businessId: "business-1",
        branches: [
          { id: "branch-1", name: "Main Branch", isActive: true },
          { id: "branch-2", name: "Downtown", isActive: true },
          { id: "branch-3", name: "Closed Outlet", isActive: false },
        ],
        permissions: ["orders.view"],
      },
      activeBranchId: "branch-1",
    });
    renderShell();
    const selector = screen.getByLabelText("Active branch");
    expect(selector).toHaveValue("branch-1");
    expect(screen.getByRole("option", { name: "Downtown" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Closed Outlet" })).not.toBeInTheDocument();
    fireEvent.change(selector, { target: { value: "branch-2" } });
    expect(useAuthStore.getState().activeBranchId).toBe("branch-2");
  });

  it("locks the branch selector during an offline session", () => {
    useAuthStore.setState({
      offlineMode: true,
      activeBranchId: "branch-1",
      user: {
        id: "user-1",
        email: "test@example.com",
        fullName: "Test User",
        role: "STAFF",
        businessId: "business-1",
        branches: [
          { id: "branch-1", name: "Main Branch", isActive: true },
          { id: "branch-2", name: "Downtown", isActive: true },
        ],
        permissions: ["orders.view"],
      },
    });

    renderShell();

    const selector = screen.getByRole("combobox", {
      name: /active branch \(locked during offline session\)/i,
    });

    expect(selector).toBeDisabled();
    expect(selector).toHaveValue("branch-1");

    fireEvent.change(selector, { target: { value: "branch-2" } });

    expect(useAuthStore.getState().activeBranchId).toBe("branch-1");
  });

  it("renders the current page content", () => {
    renderShell("/orders");

    expect(screen.getByText("Current page content")).toBeInTheDocument();
  });

  it("shows and dismisses persistent cloud backup notifications", async () => {
    renderShell("/orders");

    window.dispatchEvent(
      new CustomEvent(CLOUD_BACKUP_NOTIFICATION_EVENT, {
        detail: {
          status: "error",
          title: "Scheduled cloud backup",
          message: "Backup failed. Check the backup run details.",
          source: "scheduled",
          runId: "run-test-1",
        },
      }),
    );

    expect(await screen.findByText("Scheduled cloud backup")).toBeInTheDocument();
    expect(screen.getByText("Backup failed. Check the backup run details.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }));

    await waitFor(() => {
      expect(screen.queryByText("Scheduled cloud backup")).not.toBeInTheDocument();
    });
  });

  it("explains the limits of offline access", () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    renderShell();

    expect(screen.getByRole("status")).toHaveTextContent(
      /saved drafts and queued work stay on this device/i,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      /lists, reference data, and server actions may need a connection/i,
    );
  });

  it("opens the Quick Operation launcher from the global event", async () => {
    renderShell();

    window.dispatchEvent(
      new CustomEvent("quick-operation:open", {
        detail: {
          code: "VO",
          name: "Void Operation",
          permission: "payments.manage",
          requiresConfirmation: true,
          sensitive: true,
        },
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /void operation/i }),
      ).toBeInTheDocument();
    });
  });

  it("opens SOS through the global Quick Operation event", async () => {
    renderShell();

    window.dispatchEvent(
      new CustomEvent("quick-operation:open", {
        detail: {
          code: "SOS",
          name: "Safe Stop / Safe Exit",
          description:
            "Safely stop the current workflow while protecting unsaved and pending business state.",
          permission: "orders.update",
          requiresConfirmation: true,
          sensitive: true,
        },
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          name: /safe stop \/ safe exit/i,
        }),
      ).toBeInTheDocument();
    });
  });

  it("shows business management navigation only to authorized roles", () => {
    useAuthStore.setState({
      user: {
        id: "manager-1",
        email: "manager@example.com",
        fullName: "Branch Manager",
        role: "BRANCH_MANAGER",
        businessId: "business-1",
        branches: [{ id: "branch-1", name: "Main Branch" }],
        permissions: ["migrations.view"],
      },
    });

    renderShell();

    expect(
      screen.getByRole("link", { name: "Backup & Data Migration" }),
    ).toBeInTheDocument();
  });

  it("keeps backup and data migration visible to staff", () => {
    renderShell();

    expect(screen.getByRole("link", { name: "Backup & Data Migration" })).toBeInTheDocument();
  });

  it("shows only platform-level navigation to Platform Admin", () => {
    useAuthStore.setState({
      user: {
        id: "platform-admin-1",
        email: "platform@example.com",
        fullName: "Platform Administrator",
        role: "PLATFORM_ADMIN",
        securityRole: "PLATFORM_ADMIN",
        businessId: null,
        branches: [],
        permissions: [
          "customers.view", "orders.view", "invoices.view", "payments.view",
          "chat.view", "services.view", "inventory.view", "users.view",
          "permissions.view", "branches.view", "finance.view", "reports.view",
          "subscriptions.view", "migrations.view", "backups.run",
        ],
      },
      activeBranchId: null,
      offlineMode: false,
    });

    renderShell();

    expect(screen.getByRole("link", { name: "Platform Control Center" })).toBeInTheDocument();
    for (const label of [
      "Dashboard", "Customers", "Drop-offs / Received Orders", "Order Management",
      "Invoices & Receipts", "Payments", "Services & Price List", "Inbox",
      "Inventory", "Users", "Permissions", "Branches", "Finance", "Reports",
      "Subscription", "Backup & Data Migration",
    ]) {
      expect(screen.queryByRole("link", { name: label })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("combobox", { name: /global search/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/active branch/i)).not.toBeInTheDocument();
  });

  it("highlights the active navigation item", () => {
    renderShell("/orders");

    const ordersLink = screen.getByRole("link", { name: "Drop-offs / Received Orders" });

    expect(ordersLink).toHaveStyle({
      fontWeight: "700",
    });
  });

  it("warns at 13 minutes and clears the session at 15 minutes while preserving local work", async () => {
    vi.useFakeTimers();
    localStorage.setItem("laundry-app:sos-workspaces:business-1:user-1:branch-1", "recoverable-work");
    const fetchMock = mockAppFetch();
    renderShell();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(13 * 60 * 1000);
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    });

    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().refreshToken).toBeNull();
    expect(localStorage.getItem("laundry-app:sos-workspaces:business-1:user-1:branch-1")).toBe("recoverable-work");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/auth/logout"),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ refreshToken: "refresh-token" }),
      }),
    );
  });

  it("resets the warning and full timeout after genuine activity", async () => {
    vi.useFakeTimers();
    renderShell();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(13 * 60 * 1000);
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "a" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(13 * 60 * 1000);
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    });
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it("resets inactivity on route changes and removes timers on unmount", async () => {
    vi.useFakeTimers();
    const fetchMock = mockAppFetch();
    const view = renderShell();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12 * 60 * 1000);
    });
    fireEvent.click(screen.getByRole("link", { name: "Open orders page" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(13 * 60 * 1000);
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    });
    expect(useAuthStore.getState().accessToken).toBe("test-token");
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).includes("/auth/logout")
      ),
    ).toHaveLength(0);
  });

  it("clears the local session offline without calling server logout", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const fetchMock = mockAppFetch()
    renderShell();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
    });

    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).includes("/auth/logout")
      ),
    ).toHaveLength(0);
  });

  it("clears local state and revokes the refresh token on manual online logout", async () => {
    const fetchMock = mockAppFetch();
    renderShell();
    fireEvent.click(screen.getByText("⋮"));
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));

    expect(useAuthStore.getState().accessToken).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  });
});
