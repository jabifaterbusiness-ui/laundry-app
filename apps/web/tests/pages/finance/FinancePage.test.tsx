import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as financeApi from "../../../src/lib/finance-api.js";
import * as usersApi from "../../../src/lib/users-api.js";
import { FinancePage } from "../../../src/pages/finance/FinancePage.js";
import { useAuthStore } from "../../../src/state/auth-store.js";

vi.mock("../../../src/lib/finance-api.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../../src/lib/finance-api.js")
  >("../../../src/lib/finance-api.js");

  return {
    ...actual,
    getFinancialStatement: vi.fn(),
    listExpenses: vi.fn(),
    createExpense: vi.fn(),
    approveExpense: vi.fn(),
    rejectExpense: vi.fn(),
    recognizeExpense: vi.fn(),
    voidExpense: vi.fn(),
    getFinancialStatementConfig: vi.fn(),
    updateFinancialStatementConfig: vi.fn(),
    listFinancialStatementRecipients: vi.fn(),
    createFinancialStatementRecipient: vi.fn(),
    updateFinancialStatementRecipient: vi.fn(),
    removeFinancialStatementRecipient: vi.fn(),
  };
});

vi.mock("../../../src/lib/users-api.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../../src/lib/users-api.js")
  >("../../../src/lib/users-api.js");

  return {
    ...actual,
    listUsers: vi.fn(),
  };
});

const mockedFinanceApi = vi.mocked(financeApi);
const mockedUsersApi = vi.mocked(usersApi);

const deliveryConfig = {
  id: "config-1",
  businessId: "business-1",
  enabled: true,
  dayOfMonth: 1,
  hour: 8,
  minute: 0,
  emailEnabled: true,
  whatsappEnabled: false,
  dailyEnabled: false,
  dailyHour: 8,
  dailyMinute: 0,
  dailyEmailEnabled: true,
  dailyWhatsappEnabled: false,
  annualEnabled: false,
  annualMonth: 1,
  annualDayOfMonth: 1,
  annualHour: 8,
  annualMinute: 0,
  annualEmailEnabled: true,
  annualWhatsappEnabled: false,
  createdAt: "2026-09-01T08:00:00.000Z",
  updatedAt: "2026-09-01T08:00:00.000Z",
};

const ownerRecipient = {
  id: "recipient-owner",
  businessId: "business-1",
  userId: "user-1",
  whatsappNumber: null,
  enabled: true,
  createdAt: "2026-09-01T08:00:00.000Z",
  updatedAt: "2026-09-01T08:00:00.000Z",
  user: {
    id: "user-1",
    email: "owner@example.com",
    fullName: "Business Owner",
    role: "BUSINESS_OWNER",
    isActive: true,
  },
};

const managerUser = {
  id: "user-2",
  email: "manager@example.com",
  fullName: "Branch Manager",
  role: "BRANCH_MANAGER",
  isActive: true,
  businessId: "business-1",
  createdAt: "2026-09-01T08:00:00.000Z",
  updatedAt: "2026-09-01T08:00:00.000Z",
  branches: [],
};

const managerRecipient = {
  id: "recipient-manager",
  businessId: "business-1",
  userId: "user-2",
  whatsappNumber: "+2348012345678",
  enabled: true,
  createdAt: "2026-09-02T08:00:00.000Z",
  updatedAt: "2026-09-02T08:00:00.000Z",
  user: {
    id: "user-2",
    email: "manager@example.com",
    fullName: "Branch Manager",
    role: "BRANCH_MANAGER",
    isActive: true,
  },
};

const statement = {
  period: {
    from: "2026-09-01",
    to: "2026-09-22",
  },
  revenue: {
    grossPaymentsReceived: 125000,
    refunds: 5000,
    netRevenue: 120000,
  },
  totalOutstandingInvoices: 45000,
  expenses: {
    explicit: 20000,
    salary: 10000,
    total: 30000,
    byCategory: {
      RENT: 10000,
      SALARY: 10000,
    },
  },
  profitOrLoss: {
    amount: 90000,
    type: "PROFIT" as const,
  },
  operationalSummary: {
    totalOrders: 12,
    completedOrders: 8,
    cancelledOrders: 2,
    completionRate: 80,
  },
  detail: {
    invoices: [
      { id: "invoice-gross", invoiceNumber: "INV-000010", amount: 150000, createdAt: "2026-09-12T10:00:00.000Z" },
    ],
    payments: [
      { id: "invoice-payment", amount: 125833, source: "INVOICE_PAYMENT", createdAt: "2026-09-12T10:00:00.000Z" },
      { id: "account-credit", amount: 10000, source: "CUSTOMER_ACCOUNT_CREDIT", createdAt: "2026-09-13T10:00:00.000Z" },
    ],
    outstandingInvoices: [],
    refunds: [],
    recognizedExpenses: [],
    finalizedPayroll: [],
  },
  counts: {
    orders: 12,
    invoices: 10,
    payments: 2,
    outstandingInvoices: 1,
    refunds: 1,
    recognizedExpenses: 2,
    finalizedPayrollRecords: 1,
  },
};

const expense = {
  id: "expense-1",
  businessId: "business-1",
  branchId: "branch-1",
  category: "RENT" as const,
  status: "PENDING" as const,
  description: "Shop rent",
  amount: 50000,
  incurredAt: "2026-09-10T00:00:00.000Z",
  reference: null,
  note: null,
  createdAt: "2026-09-10T10:00:00.000Z",
  approvedAt: null,
  approvedById: null,
  recognizedAt: null,
  recognizedById: null,
  paidAt: null,
  paidById: null,
  createdBy: {
    id: "user-1",
    fullName: "Business Owner",
    email: "owner@example.com",
  },
  approvedBy: null,
  recognizedBy: null,
};

const recognizedUnpaidExpense = {
  ...expense,
  id: "expense-recognized-unpaid",
  status: "APPROVED" as const,
  description: "Transport fee for liquid soap",
  amount: 5000,
  recognizedAt: new Date().toISOString(),
  paidAt: null,
};

function renderPage(
  permissions = [
    "reports.view",
    "expenses.view",
  ],
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  useAuthStore.setState({
    accessToken: "token",
    user: {
      id: "user-1",
      businessId: "business-1",
      fullName: "Business Owner",
      role: "BUSINESS_OWNER",
      permissions,
    },
    activeBranchId: "branch-1",
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <FinancePage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();

  mockedFinanceApi.getFinancialStatement.mockResolvedValue(statement);
  mockedFinanceApi.listExpenses.mockImplementation(async (filters) =>
    filters.status === "APPROVED" ? [recognizedUnpaidExpense] : [expense],
  );
  mockedFinanceApi.createExpense.mockResolvedValue(expense);
  mockedFinanceApi.approveExpense.mockResolvedValue({
    ...expense,
    status: "APPROVED",
  });
  mockedFinanceApi.rejectExpense.mockResolvedValue({
    ...expense,
    status: "REJECTED",
  });
  mockedFinanceApi.recognizeExpense.mockResolvedValue({
    ...expense,
    status: "APPROVED",
    recognizedAt: "2026-09-22T10:00:00.000Z",
  });
  mockedFinanceApi.voidExpense.mockResolvedValue({
    ...expense,
    status: "VOID",
  });

  mockedFinanceApi.getFinancialStatementConfig.mockResolvedValue(
    deliveryConfig,
  );
  mockedFinanceApi.updateFinancialStatementConfig.mockResolvedValue(
    deliveryConfig,
  );
  mockedFinanceApi.listFinancialStatementRecipients.mockResolvedValue([
    ownerRecipient,
  ]);
  mockedFinanceApi.createFinancialStatementRecipient.mockResolvedValue(
    managerRecipient,
  );
  mockedFinanceApi.updateFinancialStatementRecipient.mockResolvedValue(
    managerRecipient,
  );
  mockedFinanceApi.removeFinancialStatementRecipient.mockResolvedValue(
    managerRecipient,
  );

  mockedUsersApi.listUsers.mockResolvedValue([managerUser]);
});

describe("FinancePage", () => {
  it("renders the financial statement for an authorized user", async () => {
    renderPage();

    expect((await screen.findAllByText("Payments received")).length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Gross invoiced" })).toBeInTheDocument();
    expect(screen.getByText("₦150,000.00")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Customer account credits" })).toBeInTheDocument();
    expect(screen.getAllByText("₦10,000.00").length).toBeGreaterThan(0);
    expect(await screen.findByRole("heading", { name: "Approved and recognized expenses not yet marked paid" })).toBeInTheDocument();
    expect(screen.getByText("Transport fee for liquid soap")).toBeInTheDocument();
    expect(screen.queryByText("Order completion rate: 80.0%")).not.toBeInTheDocument();
    expect(screen.getByText("Total outstanding invoices")).toBeInTheDocument();
    expect(screen.getAllByText("Net revenue").length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: "Operational context" })).not.toBeInTheDocument();
    expect(screen.getAllByText("₦45,000.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₦125,000.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₦120,000.00").length).toBeGreaterThan(0);
    const profitArticle = screen
      .getByRole("heading", { name: "Profit / Loss" })
      .closest("article");

    expect(profitArticle).not.toBeNull();
    expect(profitArticle).toHaveTextContent("₦90,000.00");
    expect(profitArticle).toHaveTextContent("Profit");
  });

  it("creates an expense with management permission", async () => {
    const user = userEvent.setup();

    renderPage([
      "reports.view",
      "expenses.view",
      "expenses.manage",
    ]);

    await screen.findByText("Shop rent");

    const createExpenseSection = screen
      .getByRole("heading", { name: "Record expense" })
      .closest("section");

    expect(createExpenseSection).not.toBeNull();

    await user.selectOptions(
      within(createExpenseSection as HTMLElement).getByRole("combobox"),
      "RENT",
    );

    await user.type(
      screen.getByLabelText("Description"),
      "Shop rent",
    );

    await user.type(
      screen.getByLabelText("Amount (NGN)"),
      "50000",
    );

    const incurredDate = screen.getByLabelText("Incurred date");
    await user.clear(incurredDate);
    await user.type(incurredDate, "2026-09-10");

    await user.click(
      screen.getByRole("button", { name: "Record expense" }),
    );

    await waitFor(() => {
      expect(mockedFinanceApi.createExpense).toHaveBeenCalledWith(
        {
          category: "RENT",
          description: "Shop rent",
          amount: 50000,
          incurredAt: "2026-09-10",
          reference: undefined,
          note: undefined,
        },
        { accessToken: "token" },
        "branch-1",
      );
    });
  });

  it("hides expense action buttons without the required permissions", async () => {
    renderPage([
      "reports.view",
      "expenses.view",
    ]);

    await screen.findByText("Shop rent");

    expect(
      screen.queryByRole("button", { name: "Approve" }),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Reject" }),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Void" }),
    ).not.toBeInTheDocument();
  });

  it("does not void an expense when confirmation is cancelled", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi
      .spyOn(window, "confirm")
      .mockReturnValue(false);

    renderPage([
      "reports.view",
      "expenses.view",
      "expenses.void",
    ]);

    await screen.findByText("Shop rent");

    await user.click(
      screen.getByRole("button", { name: "Void" }),
    );

    expect(confirmSpy).toHaveBeenCalledWith(
      "Void this expense of ₦50,000.00? This action cannot be undone.",
    );

    expect(mockedFinanceApi.voidExpense).not.toHaveBeenCalled();

    confirmSpy.mockRestore();
  });

  it("voids an expense after confirmation", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi
      .spyOn(window, "confirm")
      .mockReturnValue(true);
    const promptSpy = vi
      .spyOn(window, "prompt")
      .mockReturnValue("routine test void");

    renderPage([
      "reports.view",
      "expenses.view",
      "expenses.void",
    ]);

    await screen.findByText("Shop rent");

    await user.click(
      screen.getByRole("button", { name: "Void" }),
    );

    await waitFor(() => {
      expect(promptSpy).toHaveBeenCalled();
      expect(mockedFinanceApi.voidExpense).toHaveBeenCalledWith(
        "expense-1",
        "routine test void",
        { accessToken: "token" },
        "branch-1",
      );
    });

    confirmSpy.mockRestore();
    promptSpy.mockRestore();
  });

  it("reloads business-wide delivery data when the authenticated business changes", async () => {
    renderPage(["reports.view", "expenses.view", "reports.manage"]);

    await waitFor(() => {
      expect(mockedFinanceApi.getFinancialStatementConfig).toHaveBeenCalledOnce();
      expect(mockedFinanceApi.listFinancialStatementRecipients).toHaveBeenCalledOnce();
      expect(mockedUsersApi.listUsers).toHaveBeenCalledOnce();
    });

    useAuthStore.setState({
      user: {
        id: "user-2",
        businessId: "business-2",
        fullName: "Second Business Owner",
        role: "BUSINESS_OWNER",
        permissions: ["reports.view", "expenses.view", "reports.manage"],
      },
    } as never);

    await waitFor(() => {
      expect(mockedFinanceApi.getFinancialStatementConfig).toHaveBeenCalledTimes(2);
      expect(mockedFinanceApi.listFinancialStatementRecipients).toHaveBeenCalledTimes(2);
      expect(mockedUsersApi.listUsers).toHaveBeenCalledTimes(2);
    });
  });

  it("renders financial statement delivery settings and recipients", async () => {
    renderPage([
      "reports.view",
      "expenses.view",
    ]);

    expect(
      await screen.findByRole("heading", {
        name: "Automatic financial statement delivery",
      }),
    ).toBeInTheDocument();

    expect(await screen.findByRole("heading", { name: "Monthly statement" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Annual statement" })).toBeInTheDocument();
    expect(document.querySelector(".finance-delivery-schedule-grid")).toBeInTheDocument();

    expect(
      await screen.findByRole("checkbox", {
      name: "Automatically send the monthly financial statement",
    }),
    ).toBeChecked();

    expect(
      await screen.findByRole("checkbox", {
        name: "Automatically send the previous calendar year’s financial statement",
      }),
    ).not.toBeChecked();

    expect(
      await screen.findByRole("checkbox", {
      name: "Email",
    }),
    ).toBeChecked();

    expect(
      await screen.findByRole("checkbox", {
      name: "WhatsApp",
    }),
    ).not.toBeChecked();

    const ownerRow = screen.getByRole("row", {
      name: /Business Owner.*owner@example\.com.*Business Owner.*Enabled/,
    });

    expect(ownerRow).toBeInTheDocument();
    expect(within(ownerRow).getByText("owner@example.com")).toBeInTheDocument();
  });

  it("replaces zero when entering the monthly delivery minute", async () => {
    const user = userEvent.setup();

    renderPage([
      "reports.view",
      "expenses.view",
      "reports.manage",
    ]);

    const deliverySection = await screen.findByRole("heading", {
      name: "Automatic financial statement delivery",
    });

    const section = deliverySection.closest("section");
    expect(section).not.toBeNull();

    const monthlyMinute = await within(
      section as HTMLElement,
    ).findByLabelText("Minute");

    await user.click(monthlyMinute);
    await user.keyboard("5");
    expect(monthlyMinute).toHaveValue(5);
    expect(within(section as HTMLElement).queryByLabelText("Daily minute")).not.toBeInTheDocument();
  });

  it("saves monthly and annual WhatsApp statement channels when selected", async () => {
    const user = userEvent.setup();

    renderPage([
      "reports.view",
      "expenses.view",
      "reports.manage",
    ]);

    await screen.findByRole("heading", {
      name: "Automatic financial statement delivery",
    });

    const deliverySection = screen
      .getByRole("heading", {
        name: "Automatic financial statement delivery",
      })
      .closest("section");

    expect(deliverySection).not.toBeNull();

    const section = deliverySection as HTMLElement;

    const dayInput = await within(section).findByLabelText("Day of month");
    const hourInput = await within(section).findByLabelText("Hour");
    const minuteInput = await within(section).findByLabelText("Minute");

    await user.clear(dayInput);
    await user.type(dayInput, "15");

    await user.clear(hourInput);
    await user.type(hourInput, "9");

    await user.clear(minuteInput);
    await user.type(minuteInput, "30");

    const monthlyWhatsApp = await within(section).findByRole("checkbox", { name: "WhatsApp" });
    expect(monthlyWhatsApp).toBeEnabled();
    expect(within(section).queryByRole("checkbox", { name: "Daily WhatsApp" })).not.toBeInTheDocument();
    expect(within(section).getByRole("checkbox", { name: "Annual WhatsApp" })).toBeEnabled();
    expect(within(section).getByText(/WhatsApp delivery requires a connected business WhatsApp number/i)).toHaveAttribute("role", "note");
    await user.click(monthlyWhatsApp);

    await user.click(
      within(section).getByRole("button", {
        name: "Save delivery settings",
      }),
    );

    await waitFor(() => {
      expect(
        mockedFinanceApi.updateFinancialStatementConfig,
      ).toHaveBeenCalledWith(
        {
          enabled: true,
          dayOfMonth: 15,
          hour: 9,
          minute: 30,
          emailEnabled: true,
          whatsappEnabled: true,
          dailyEnabled: false,
          dailyHour: 8,
          dailyMinute: 0,
          dailyEmailEnabled: true,
          dailyWhatsappEnabled: false,
          annualEnabled: false,
          annualMonth: 1,
          annualDayOfMonth: 1,
          annualHour: 8,
          annualMinute: 0,
          annualEmailEnabled: true,
          annualWhatsappEnabled: false,
        },
        { accessToken: "token" },
      );
    });
  });

  it("blocks saving enabled delivery when no channel is selected", async () => {
    const user = userEvent.setup();

    renderPage([
      "reports.view",
      "expenses.view",
      "reports.manage",
    ]);

    await screen.findByRole("heading", {
      name: "Automatic financial statement delivery",
    });

    const deliverySection = screen
      .getByRole("heading", {
        name: "Automatic financial statement delivery",
      })
      .closest("section");

    expect(deliverySection).not.toBeNull();

    const section = deliverySection as HTMLElement;

    await user.click(await within(section).findByRole("checkbox", {
      name: "Email",
    }));

    await user.click(
      within(section).getByRole("button", {
        name: "Save delivery settings",
      }),
    );

    expect(
      await screen.findByText(
        "At least one delivery channel must be enabled when statements are enabled.",
      ),
    ).toBeInTheDocument();

    expect(
      mockedFinanceApi.updateFinancialStatementConfig,
    ).not.toHaveBeenCalled();
  });

  it("adds an authorized recipient with a WhatsApp number", async () => {
    const user = userEvent.setup();

    renderPage([
      "reports.view",
      "expenses.view",
      "reports.manage",
    ]);

    await screen.findByRole("heading", {
      name: "Automatic financial statement delivery",
    });

    const recipientSection = screen
      .getByRole("heading", {
        name: "Authorized recipients",
      })
      .closest("section");

    expect(recipientSection).not.toBeNull();

    const section = recipientSection as HTMLElement;

    await user.selectOptions(
      await within(section).findByRole("combobox"),
      "user-2",
    );

    await user.type(
      within(section).getByLabelText("WhatsApp number"),
      "+2348012345678",
    );
    const consentSource = within(section).getByLabelText(
      "How did this recipient consent to WhatsApp statements?",
    );
    await user.selectOptions(consentSource, "USER_WRITTEN");
    await waitFor(() => expect(consentSource).toHaveValue("USER_WRITTEN"));

    const addRecipientButton = within(section).getByRole("button", {
      name: "Add recipient",
    });
    await waitFor(() => expect(addRecipientButton).toBeEnabled());
    await user.click(addRecipientButton);

    await waitFor(() => {
      expect(
        mockedFinanceApi.createFinancialStatementRecipient,
      ).toHaveBeenCalledWith(
        {
          userId: "user-2",
          whatsappNumber: "+2348012345678",
          whatsappOptInSource: "USER_WRITTEN",
        },
        { accessToken: "token" },
      );
    });
  });

  it("hides delivery management controls without reports.manage", async () => {
    renderPage([
      "reports.view",
      "expenses.view",
    ]);

    await screen.findByRole("heading", {
      name: "Automatic financial statement delivery",
    });

    expect(
      screen.queryByRole("button", {
        name: "Save delivery settings",
      }),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", {
        name: "Add recipient",
      }),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", {
        name: /Disable|Enable|Remove/,
      }),
    ).not.toBeInTheDocument();
  });

  it("keeps the active Business Owner recipient protected", async () => {
    renderPage([
      "reports.view",
      "expenses.view",
      "reports.manage",
    ]);

    const row = await screen.findByRole("row", {
      name: /Business Owner.*owner@example\.com.*Business Owner.*Enabled/,
    });

    const disableButton = within(row).queryByRole("button", {
      name: /Disable|Enable/,
    });
    const removeButton = within(row).queryByRole("button", {
      name: "Remove",
    });

    expect(disableButton).toBeDisabled();
    expect(removeButton).toBeDisabled();

    expect(
      screen.getByText(
        "Business Owner must remain a recipient",
      ),
    ).toBeInTheDocument();

    expect(
      mockedFinanceApi.updateFinancialStatementRecipient,
    ).not.toHaveBeenCalled();

    expect(
      mockedFinanceApi.removeFinancialStatementRecipient,
    ).not.toHaveBeenCalled();
  });

  it("allows management to disable and remove a non-owner recipient", async () => {
    const user = userEvent.setup();

    mockedFinanceApi.listFinancialStatementRecipients.mockResolvedValue([
      ownerRecipient,
      managerRecipient,
    ]);

    renderPage([
      "reports.view",
      "expenses.view",
      "reports.manage",
    ]);

    const managerRow = await screen.findByRole("row", {
      name: /Branch Manager.*manager@example\.com.*Branch Manager.*\+2348012345678.*Enabled/,
    });

    expect(managerRow).not.toBeNull();

    const row = managerRow as HTMLElement;

    await user.click(
      within(row).getByRole("button", {
        name: "Disable",
      }),
    );

    await waitFor(() => {
      expect(
        mockedFinanceApi.updateFinancialStatementRecipient,
      ).toHaveBeenCalledWith(
        "recipient-manager",
        { enabled: false },
        { accessToken: "token" },
      );
    });

    const confirmSpy = vi
      .spyOn(window, "confirm")
      .mockReturnValue(true);

    await user.click(
      within(row).getByRole("button", {
        name: "Remove",
      }),
    );

    await waitFor(() => {
      expect(
        mockedFinanceApi.removeFinancialStatementRecipient,
      ).toHaveBeenCalledWith(
        "recipient-manager",
        { accessToken: "token" },
      );
    });

    confirmSpy.mockRestore();
  });

});
