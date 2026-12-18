import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { DashboardPage } from "./DashboardPage.js";
import { getDashboardReport, getTodaysReport } from "../lib/reports-api.js";
import { getBusinessBranding } from "../lib/businesses-api.js";

vi.mock("../lib/businesses-api.js", () => ({
  getBusinessBranding: vi.fn(),
}));

vi.mock("../lib/reports-api.js", () => ({
  getDashboardReport: vi.fn(),
  getTodaysReport: vi.fn(),
}));

vi.mock("../state/auth-store.js", () => ({
  useAuthStore: (selector: (state: {
    user: { fullName: string; role: string; securityRole: string; permissions: string[] };
    accessToken: string;
    activeBranchId: string;
  }) => unknown) =>
    selector({
      user: mockUser,
      accessToken: "token",
      activeBranchId: "branch-1",
    }),
}));

const mockedGetDashboardReport = vi.mocked(getDashboardReport);
const mockedGetTodaysReport = vi.mocked(getTodaysReport);
const mockedGetBusinessBranding = vi.mocked(getBusinessBranding);

const mockUser = {
  fullName: "Jane Manager",
  role: "Branch Manager",
  securityRole: "BRANCH_MANAGER",
  permissions: [
    "reports.view",
    "orders.view",
    "orders.create",
  ],
};

const report = {
  period: {
    from: "2026-09-01T00:00:00.000Z",
    to: "2026-09-11T23:59:59.999Z",
  },
  orders: { total: 120, orderValue: 538156, completed: 90, cancelled: 10, completionRate: 81.8 },
  invoices: {
    total: 100,
    totalAmount: 1000000,
    collectedAmount: 650000,
    outstandingAmount: 350000,
    collectionRate: 65,
    collectionStatement: [
      {
        invoiceId: "invoice-1",
        invoiceNumber: "INV-000001",
        amount: 1000000,
        collected: 650000,
        outstanding: 350000,
        date: "2026-09-02T00:00:00.000Z",
        status: "ISSUED",
      },
    ],
    outstandingByYearMonth: {
      "2026": {
        September: {
          invoiceCount: 1,
          outstandingAmount: 350000,
          invoices: [
            {
              invoiceId: "invoice-1",
              invoiceNumber: "INV-000001",
              amount: 1000000,
              outstanding: 350000,
              date: "2026-09-02T00:00:00.000Z",
            },
          ],
        },
      },
    },
  },
  payments: {
    received: 700000,
    accountCredits: 0,
    accountApplied: 0,
    refunded: 50000,
    netReceived: 650000,
    byMethod: { CASH: 400000, POS: 100000, TRANSFER: 200000, PAY_FROM_ACCOUNT: 0 },
  },
  expenses: { total: 0, items: [] },
  customers: { active: 84 },
  inventory: {
    stockItems: 31,
    movements: 76,
  },
  pickup: {
    pickedUpCount: 70,
    unpickedCount: 30,
    totalGarments: 100,
  },
  managementInsights: [],
};

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetBusinessBranding.mockResolvedValue({
    id: "business-1",
    name: "Fresh Press Laundry",
    phone: null,
    email: null,
    website: null,
    address: null,
    logoUrl: null,
    receiptPrimaryColor: null,
    receiptAccentColor: null,
    receiptBackgroundColor: null,
    receiptTextColor: null,
    receiptHeaderStyle: null,
  });
});

describe("DashboardPage", () => {
  it("shows the saved business name instead of the product name", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);

    renderDashboard();

    expect(await screen.findByText("Fresh Press Laundry")).toBeInTheDocument();
    expect(screen.queryByText("Laundry Angel")).not.toBeInTheDocument();
  });

  it("shows a distinctive Today's Report entry for users with report permission", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);

    renderDashboard();

    const reportButton = await screen.findByRole("button", { name: /Today's Report/ });
    expect(reportButton).toHaveClass("dashboard-report-entry-button");
    expect(reportButton).toHaveAttribute("aria-controls", "dashboard-todays-report");
  });

  it("explains report access requirements without exposing the report action", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);
    mockUser.permissions = ["orders.view", "orders.create"];

    renderDashboard();

    expect(await screen.findByText(/Report access is restricted/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Today's Report/ })).not.toBeInTheDocument();
    expect(mockedGetTodaysReport).not.toHaveBeenCalled();
    mockUser.permissions = ["reports.view", "orders.view", "orders.create"];
  });

  it("renders dashboard KPIs from the report", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);

    renderDashboard();

    expect(await screen.findByText(/120 orders received/)).toBeInTheDocument();
    expect(screen.getByText("₦1,000,000")).toBeInTheDocument();
    expect(screen.getAllByText("₦350,000")).toHaveLength(2);
    expect(screen.getAllByText("₦650,000")).toHaveLength(2);
    expect(screen.getAllByText("₦700,000")).toHaveLength(2);
    expect(screen.getByText("Total Invoice Value")).toBeInTheDocument();
    expect(screen.getByText("Value of all invoices issued · 100 invoices")).toBeInTheDocument();
    expect(screen.getByText("Unpaid Invoice Balance")).toBeInTheDocument();
    expect(screen.getByText("Amount customers still owe")).toBeInTheDocument();
    expect(screen.getByText("Payments Received")).toBeInTheDocument();
    expect(screen.getByText("Actual payments collected against invoices")).toBeInTheDocument();
    expect(screen.getByText("Net payments retained")).toBeInTheDocument();
    expect(screen.getByText("84")).toBeInTheDocument();
    expect(screen.getByText("31")).toBeInTheDocument();
    expect(screen.getByText("65%")).toBeInTheDocument();
  });

  it("opens the daily report with collections and pickup totals", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);
    mockedGetTodaysReport.mockResolvedValue({
      date: "2026-11-14",
      timeZone: "Africa/Lagos",
      period: {
        from: "2026-11-13T23:00:00.000Z",
        to: "2026-11-14T23:00:00.000Z",
      },
      orders: {
        orderValueReceived: 200000,
      },
      payments: {
        transactionCount: 4,
        amountReceived: 50000,
        accountCredits: 0,
        refundAmount: 5000,
        netCollected: 45000,
      },
      pickups: {
        orderCount: 5,
        orderValue: 150000,
      },
    });

    renderDashboard();
    fireEvent.click(await screen.findByRole("button", { name: /Today's Report/ }));

    expect(await screen.findByText("₦200,000")).toBeInTheDocument();
    expect(screen.getByText("Drop-off / Received Order Value")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open all drop-offs / received orders on 2026-11-14" })).toHaveAttribute("href", expect.stringContaining("reportMetric=orders"));
    expect(screen.getByText("Refunds")).toBeInTheDocument();
    expect(screen.getByText("Net Payment Received")).toBeInTheDocument();
    expect(screen.getByText("Total Pickups")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open all orders picked up on 2026-11-14/ })).toHaveAttribute("href", expect.stringContaining("reportMetric=pickups"));
    expect(screen.getByText("Full value of drop-offs / received orders today, paid or unpaid")).toBeInTheDocument();
    expect(screen.getByText("Payments received today less refunds")).toBeInTheDocument();
    expect(screen.getByText("Orders picked up today · Order value: ₦150,000")).toBeInTheDocument();
    expect(screen.getByText("₦5,000")).toBeInTheDocument();
    expect(screen.getByText("₦45,000")).toBeInTheDocument();
    expect(mockedGetTodaysReport).toHaveBeenCalledWith(
      { accessToken: "token" },
      "branch-1",
    );
  });

  it("shows loading skeletons while the report is loading", () => {
    mockedGetDashboardReport.mockReturnValue(new Promise(() => {}));

    renderDashboard();

    expect(screen.getByLabelText("Loading dashboard metrics")).toBeInTheDocument();
  });

  it("shows an error with retry", async () => {
    mockedGetDashboardReport.mockRejectedValue(new Error("Network error"));

    renderDashboard();

    expect(
      await screen.findByText("Unable to load your dashboard"),
    ).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("uses the selected date range when loading the report", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);

    renderDashboard();

    await waitFor(() => {
      expect(mockedGetDashboardReport).toHaveBeenCalledWith(
        expect.objectContaining({
          from: expect.any(String),
          to: expect.any(String),
        }),
        { accessToken: "token" },
        "branch-1",
      );
    });
  });

  it("makes every business KPI card clickable to its relevant workflow", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);

    renderDashboard();

    await screen.findByText(/120 orders received/);
    expect(await screen.findByText("Total received-order value")).toBeInTheDocument();

    expect(screen.getByRole("link", { name: /View drop-offs \/ received orders/i })).toHaveAttribute(
      "href",
      "/orders",
    );
    expect(screen.getByRole("link", { name: "View invoices" })).toHaveAttribute(
      "href",
      "/invoices",
    );
    expect(
      screen.getByRole("link", { name: "View unpaid invoices" }),
    ).toHaveAttribute("href", "/invoices");
    expect(screen.getByRole("link", { name: "View payments" })).toHaveAttribute(
      "href",
      "/payments",
    );
    expect(
      screen.getByRole("link", { name: "View customers" }),
    ).toHaveAttribute("href", "/customers");
    expect(
      screen.getByRole("link", { name: "View inventory" }),
    ).toHaveAttribute("href", "/inventory");
  });

  it("shows Subscription only to the Business Owner", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);

    renderDashboard();

    await screen.findByText(/120 orders received/);

    expect(
      screen.queryByRole("link", { name: /Subscription.*Open subscription/i }),
    ).not.toBeInTheDocument();

    mockUser.securityRole = "BUSINESS_OWNER";

    renderDashboard();

    const subscriptionLink = await screen.findByRole("link", {
      name: /Subscription.*Open subscription/i,
    });

    expect(subscriptionLink).toHaveAttribute("href", "/subscription");
  });

  it("renders permission-aware workspace cards", async () => {
    mockedGetDashboardReport.mockResolvedValue(report);

    renderDashboard();

    await screen.findByText(/120 orders received/);

    expect(screen.getByRole("heading", { name: "Business areas" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Orders.*Open workspace/i })).toHaveAttribute(
      "href",
      "/orders",
    );
    expect(screen.queryByRole("link", { name: /Finance.*Open workspace/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Customers.*Open workspace/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Invoices.*Open workspace/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Payments.*Open workspace/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Inventory.*Open workspace/i })).not.toBeInTheDocument();
  });
});
