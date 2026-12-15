import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReportsPage } from "../../../src/pages/reports/ReportsPage.js";
import { useAuthStore } from "../../../src/state/auth-store.js";
import { ApiError } from "../../../src/lib/api-client.js";
import * as reportsApi from "../../../src/lib/reports-api.js";

vi.mock("../../../src/lib/reports-api.js");

const report = {
  period: {
    from: "2026-09-01T00:00:00.000Z",
    to: "2026-09-07T00:00:00.000Z",
  },
  orders: { total: 12, orderValue: 538156, completed: 8, cancelled: 2, completionRate: 80 },
  invoices: {
    total: 10,
    totalAmount: 125000,
    collectedAmount: 85000,
    outstandingAmount: 40000,
    collectionRate: 68,
    collectionStatement: [
      {
        invoiceId: "invoice-1",
        invoiceNumber: "INV-000001",
        amount: 125000,
        collected: 85000,
        outstanding: 40000,
        date: "2026-09-02T00:00:00.000Z",
        status: "ISSUED",
      },
    ],
    outstandingByYearMonth: {
      "2026": {
        September: {
          invoiceCount: 1,
          outstandingAmount: 40000,
          invoices: [
            {
              invoiceId: "invoice-1",
              invoiceNumber: "INV-000001",
              amount: 125000,
              outstanding: 40000,
              date: "2026-09-02T00:00:00.000Z",
            },
          ],
        },
      },
    },
  },
  payments: {
    received: 90000,
    accountCredits: 5000,
    accountApplied: 5000,
    refunded: 5000,
    netReceived: 85000,
    byMethod: { CASH: 50000, POS: 25000, TRANSFER: 10000, PAY_FROM_ACCOUNT: 0 },
  },
  expenses: {
    total: 40000,
    items: [{ id: "expense-1", description: "Detergent", category: "INVENTORY", incurredAt: "2026-09-04T10:00:00.000Z", amount: 40000, reference: "SUP-1", note: "Stock refill" }],
  },
  pickup: {
    pickedUpCount: 8,
    unpickedCount: 4,
    totalGarments: 12,
  },
  customers: { active: 24 },
  managementInsights: [
    "Unpaid customer balances total ₦40,000.",
    "4 garments remain unpicked.",
    "Collection performance is 72.0%.",
  ],
  inventory: {
    stockItems: 8,
    movements: 17,
  },
};

const annualReport = {
  period: {
    year: 2026,
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-12-31T23:59:59.999Z",
  },
  currencyCode: "NGN",
  revenue: {
    grossPaymentsReceived: 1000000,
    refunds: 50000,
    netRevenue: 950000,
  },
  expenses: {
    explicit: 200000,
    salary: 300000,
    total: 500000,
    byCategory: {
      RENT: 200000,
      SALARY: 300000,
    },
  },
  profitOrLoss: {
    amount: 450000,
    type: "PROFIT" as const,
  },
  collection: {
    annualInvoiceCount: 10,
    annualInvoiceAmount: 1000000,
    annualCollectedAmount: 800000,
    annualOutstandingAmount: 200000,
    collectionRate: 80,
    yearEndOutstandingAmount: 200000,
  },
  outstandingByYearMonth: {},
  monthlyTrend: [
    {
      month: "January",
      grossRevenue: 100000,
      refunds: 5000,
      netRevenue: 95000,
      explicitExpenses: 20000,
      salaryExpense: 30000,
      totalExpenses: 50000,
      profitOrLoss: 45000,
    },
  ],
  branchSummary: {},
  operationalSummary: { totalOrders: 120, completedOrders: 90, cancelledOrders: 10, completionRate: 81.8 },
  managementInsights: ["Collection performance was 80.0%."],
};

const operationalSchedule = {
  id: "schedule-1", businessId: "22222222-2222-4222-8222-222222222222", enabled: true,
  dailyEnabled: true, dailyHour: 8, dailyMinute: 0, dailyEmailEnabled: true, dailyWhatsappEnabled: false,
  monthlyEnabled: true, monthlyDayOfMonth: 1, monthlyHour: 8, monthlyMinute: 0, monthlyEmailEnabled: true, monthlyWhatsappEnabled: false,
  annualEnabled: true, annualMonth: 1, annualDayOfMonth: 1, annualHour: 8, annualMinute: 0, annualEmailEnabled: true, annualWhatsappEnabled: false,
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ReportsPage />
    </QueryClientProvider>,
  );
}

describe("ReportsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    useAuthStore.setState({
      user: {
        id: "11111111-1111-4111-8111-111111111111",
        email: "owner@example.com",
        fullName: "Business Owner",
        role: "BUSINESS_OWNER",
        businessId: "22222222-2222-4222-8222-222222222222",
        isActive: true,
        branches: [
          {
            id: "33333333-3333-4333-8333-333333333333",
            name: "Main Branch",
          },
        ],
        permissions: ["reports.view"],
      },
      accessToken: "test-token",
      refreshToken: null,
      activeBranchId: "33333333-3333-4333-8333-333333333333",
    });

    vi.mocked(reportsApi.getDashboardReport).mockResolvedValue(report);
    vi.mocked(reportsApi.getAnnualReport).mockResolvedValue(annualReport);
    vi.mocked(reportsApi.getOperationalReportConfig).mockResolvedValue(operationalSchedule);
    vi.mocked(reportsApi.updateOperationalReportConfig).mockResolvedValue(operationalSchedule);
    vi.mocked(reportsApi.sendCustomOperationalReport).mockResolvedValue({ submitted: 1, failed: 0, skipped: 0, message: "Custom operational report delivery processed." });
  });

  it("loads operational schedules and sends custom-period reports to shared Finance recipients", async () => {
    const user = userEvent.setup();
    useAuthStore.setState((state) => ({
      ...state,
      user: state.user ? { ...state.user, permissions: ["reports.view", "reports.manage"] } : state.user,
    }));
    renderPage();

    expect(await screen.findByRole("heading", { name: "Operational report delivery schedule" })).toBeInTheDocument();
    expect(reportsApi.getOperationalReportConfig).toHaveBeenCalledWith({ accessToken: "test-token" });
    await screen.findByText("Total drop-offs / received orders: 12");
    expect(await screen.findByText("Total received-order value: ₦538,156.00")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send selected-period report to shared recipients" }));
    await waitFor(() => expect(reportsApi.sendCustomOperationalReport).toHaveBeenCalledWith(
      { from: expect.any(String), to: expect.any(String) },
      { accessToken: "test-token" },
      "33333333-3333-4333-8333-333333333333",
    ));
    expect(await screen.findByText(/1 delivery submitted/)).toBeInTheDocument();
  });

  it("saves operational report schedule settings", async () => {
    const user = userEvent.setup();
    useAuthStore.setState((state) => ({
      ...state,
      user: state.user ? { ...state.user, permissions: ["reports.view", "reports.manage"] } : state.user,
    }));
    renderPage();
    await screen.findByRole("button", { name: "Save operational schedule" });
    await user.click(screen.getByRole("button", { name: "Save operational schedule" }));
    await waitFor(() => expect(reportsApi.updateOperationalReportConfig).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, dailyEnabled: true, monthlyEnabled: true, annualEnabled: true }),
      { accessToken: "test-token" },
    ));
  });

  it("loads and displays the dashboard report", async () => {
    renderPage();

    expect(await screen.findByText("Total drop-offs / received orders: 12")).toBeInTheDocument();
    expect(screen.getByText("Order completion rate: 80.0%")).toBeInTheDocument();
    expect(screen.getByText("Completed orders: 8")).toBeInTheDocument();
    expect(screen.getByText("Total invoices: 10")).toBeInTheDocument();
    expect(screen.getByText("Total Invoice Value: ₦125,000")).toBeInTheDocument();
    expect(screen.getAllByText("Unpaid Invoice Balance: ₦40,000")).toHaveLength(2);
    expect(screen.getByText("Payments Received: ₦90,000")).toBeInTheDocument();
    expect(screen.getByText("Direct customer payments plus customer-account funding, counted once")).toBeInTheDocument();
    expect(screen.getByText("Refunds Paid: ₦5,000")).toBeInTheDocument();
    expect(screen.getByText("Net Payments Retained: ₦85,000")).toBeInTheDocument();
    expect(screen.getByText("Customer account funding: ₦5,000")).toBeInTheDocument();
    expect(screen.getByText("Customer account applied to invoices: ₦5,000")).toBeInTheDocument();
    expect(screen.getByText("Cash: ₦50,000")).toBeInTheDocument();
    expect(screen.getByText("POS: ₦25,000")).toBeInTheDocument();
    expect(screen.getByText("Total approved expenses: ₦40,000")).toBeInTheDocument();
    expect(screen.getByText("Detergent")).toBeInTheDocument();
    expect(screen.getByText("Active customers: 24")).toBeInTheDocument();
    expect(screen.getByText("Stock items: 8")).toBeInTheDocument();
    expect(screen.getByText("Movements: 17")).toBeInTheDocument();
  });

  it("loads and displays the annual financial report", async () => {
    renderPage();

    expect(
      await screen.findByText("Annual Financial Report"),
    ).toBeInTheDocument();

    expect(
      await screen.findByText("Payments received: ₦1,000,000"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Order completion rate: 81.8%"),
    ).toBeInTheDocument();

    expect(
      screen.getByText("Total Invoice Value: ₦1,000,000"),
    ).toBeInTheDocument();

    expect(
      screen.getAllByText("Value of all invoices issued").length,
    ).toBeGreaterThanOrEqual(1);

    expect(
      screen.getByText("Applied to invoices: ₦800,000"),
    ).toBeInTheDocument();

    expect(
      screen.getByText("Collection rate: 80.0%"),
    ).toBeInTheDocument();

    expect(
      screen.getByText("TOTAL OUTSTANDING INVOICES: ₦200,000"),
    ).toBeInTheDocument();

    expect(
      screen.getByText("Collection performance was 80.0%."),
    ).toBeInTheDocument();

    expect(reportsApi.getAnnualReport).toHaveBeenCalledWith(
      new Date().getFullYear(),
      { accessToken: "test-token" },
      "33333333-3333-4333-8333-333333333333",
    );
  });

  it("applies a selected date range", async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Total drop-offs / received orders: 12");

    const dateInputs = screen.getAllByDisplayValue(/2026-/);

    await user.clear(dateInputs[0]);
    await user.type(dateInputs[0], "2026-08-01");
    await user.clear(dateInputs[1]);
    await user.type(dateInputs[1], "2026-08-31");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(reportsApi.getDashboardReport).toHaveBeenLastCalledWith(
        {
          from: "2026-08-01",
          to: "2026-08-31",
        },
        { accessToken: "test-token" },
        "33333333-3333-4333-8333-333333333333",
      );
    });
  });

  it("switches to all-time reporting", async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Total drop-offs / received orders: 12");

    await user.click(screen.getByRole("button", { name: "All time" }));

    await waitFor(() => {
      expect(reportsApi.getDashboardReport).toHaveBeenLastCalledWith(
        {},
        { accessToken: "test-token" },
        "33333333-3333-4333-8333-333333333333",
      );
    });
  });

  it("blocks an invalid date range", async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("Total drop-offs / received orders: 12");

    const dateInputs = screen.getAllByDisplayValue(/2026-/);

    await user.clear(dateInputs[0]);
    await user.type(dateInputs[0], "2026-09-07");
    await user.clear(dateInputs[1]);
    await user.type(dateInputs[1], "2026-09-01");

    expect(
      screen.getByText(
        "The From date must be before or equal to the To date.",
      ),
    ).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("displays an API error and retries", async () => {
    const user = userEvent.setup();

    vi.mocked(reportsApi.getDashboardReport)
      .mockRejectedValueOnce(new ApiError("Reports unavailable", 500))
      .mockResolvedValueOnce(report);

    renderPage();

    expect(
      await screen.findByText("Reports unavailable"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Total drop-offs / received orders: 12")).toBeInTheDocument();
    expect(reportsApi.getDashboardReport).toHaveBeenCalledTimes(2);
  });
});
