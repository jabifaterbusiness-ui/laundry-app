import { useEffect, useLayoutEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseStatus,
  approveExpense,
  createExpense,
  getFinancialStatement,
  sendFinancialStatementNow,
  listExpenses,
  recognizeExpense,
  rejectExpense,
  voidExpense,
  getFinancialStatementConfig,
  updateFinancialStatementConfig,
  listFinancialStatementRecipients,
  createFinancialStatementRecipient,
  updateFinancialStatementRecipient,
  removeFinancialStatementRecipient,
  type FinancialStatementConfig,
  type FinancialStatement,
  type Expense,
} from "../../lib/finance-api.js";
import { hasPermission } from "../../lib/permissions.js";
import { getCurrentUser } from "../../lib/auth-api.js";
import { ApiError } from "../../lib/api-client.js";
import { listUsers } from "../../lib/users-api.js";
import { useAuthStore } from "../../state/auth-store.js";
import { getBusinessBranding, type BusinessBranding } from "../../lib/businesses-api.js";
import { downloadExcelXml } from "../../lib/table-export.js";
import "./FinancePage.css";

function dateInputValue(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function startOfCurrentMonth(): string {
  const now = new Date();
  return dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1));
}

function formatMoney(amount: number): string {
  if (!Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatDate(value: string | null): string {
  if (!value) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
  }).format(new Date(value));
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function startOfCurrentYear(): string {
  const now = new Date();
  return dateInputValue(new Date(now.getFullYear(), 0, 1));
}

type StatementExportRow = {
  section: string;
  item: string;
  value: string | number;
};

function exportFinancialStatement(
  statement: FinancialStatement,
  business: BusinessBranding | undefined,
  from: string,
  to: string,
  unpaidRecognizedExpenses: Expense[],
) {
  const rows: StatementExportRow[] = [
    { section: "Business", item: "Name", value: business?.name ?? "LaundryAngel" },
    { section: "Business", item: "Address", value: business?.address ?? "" },
    { section: "Business", item: "Phone", value: business?.phone ?? "" },
    { section: "Business", item: "Email", value: business?.email ?? "" },
    { section: "Business", item: "Website", value: business?.website ?? "" },
    { section: "Business", item: "Logo URL", value: business?.logoUrl ?? "" },
    { section: "Period", item: "From", value: statement.period.from },
    { section: "Period", item: "To", value: statement.period.to },
    { section: "Invoices", item: "Gross invoiced", value: statement.detail.invoices.reduce((sum, invoice) => sum + (Number.isFinite(invoice.amount) ? invoice.amount : 0), 0) },
    { section: "Revenue", item: "Payments received", value: statement.revenue.grossPaymentsReceived },
    { section: "Revenue", item: "Direct invoice payments (excluding customer account credits)", value: Math.max(statement.revenue.grossPaymentsReceived - statement.detail.payments.filter((payment) => payment.source === "CUSTOMER_ACCOUNT_CREDIT").reduce((sum, payment) => sum + payment.amount, 0), 0) },
    { section: "Revenue", item: "Customer account credits (included in payments received)", value: statement.detail.payments.filter((payment) => payment.source === "CUSTOMER_ACCOUNT_CREDIT").reduce((sum, payment) => sum + payment.amount, 0) },
    { section: "Revenue", item: "Refunds paid", value: statement.revenue.refunds },
    { section: "Revenue", item: "Net revenue", value: statement.revenue.netRevenue },
  ];

  for (const expense of statement.detail.recognizedExpenses) {
    rows.push({
      section: "Expenses",
      item: expense.description || label(expense.category),
      value: expense.amount,
    });
  }
  for (const expense of unpaidRecognizedExpenses) {
    rows.push({
      section: "Recognized but unpaid — excluded from cash-basis total",
      item: expense.description || label(expense.category),
      value: expense.amount,
    });
  }
  for (const payroll of statement.detail.finalizedPayroll) {
    rows.push({
      section: "Expenses",
      item: `Salary — ${payroll.employeeId}`,
      value: payroll.grossPay,
    });
  }
  rows.push(
    { section: "Expenses", item: "TOTAL EXPENSES", value: statement.expenses.total },
    { section: "Profit / Loss", item: statement.profitOrLoss.type, value: statement.profitOrLoss.amount },
    { section: "Outstanding invoices", item: "TOTAL OUTSTANDING INVOICES", value: statement.totalOutstandingInvoices },
  );

  const title = `${business?.name ?? "LaundryAngel"} Financial Statement — ${from} to ${to}`;
  downloadExcelXml(
    title,
    `Financial_Statement_${from}_${to}`,
    [
      { header: "Section", value: (row) => row.section },
      { header: "Item", value: (row) => row.item },
      { header: "Value", value: (row) => row.value },
    ],
    rows,
  );
}

function label(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function FinancePage() {
  const queryClient = useQueryClient();
  const { accessToken, activeBranchId, user, setUser } = useAuthStore();
  const businessId = user?.businessId ?? null;
  const userId = user?.id ?? null;

  const [from, setFrom] = useState(startOfCurrentMonth);
  const [to, setTo] = useState(() => dateInputValue(new Date()));
  const [newExpenseCategory, setNewExpenseCategory] =
    useState<ExpenseCategory | "">("");
  const [expenseFilterCategory, setExpenseFilterCategory] =
    useState<ExpenseCategory | "">("");
  const [expenseMonth, setExpenseMonth] = useState("");
  const [expenseFrom, setExpenseFrom] = useState("");
  const [expenseTo, setExpenseTo] = useState("");
  const [status, setStatus] = useState<ExpenseStatus | "">("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [incurredAt, setIncurredAt] = useState(() =>
    dateInputValue(new Date()),
  );
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [actionError, setActionError] = useState("");
  const [permissionsRefreshing, setPermissionsRefreshing] = useState(
    Boolean(accessToken),
  );

  const [deliveryEnabled, setDeliveryEnabled] = useState(true);
  const [deliveryDay, setDeliveryDay] = useState("1");
  const [deliveryHour, setDeliveryHour] = useState("8");
  const [deliveryMinute, setDeliveryMinute] = useState("0");
  const [deliveryEmailEnabled, setDeliveryEmailEnabled] = useState(true);
  const [deliveryWhatsappEnabled, setDeliveryWhatsappEnabled] = useState(false);
  const [deliveryMessage, setDeliveryMessage] = useState("");
  const [statementDeliveryMessage, setStatementDeliveryMessage] = useState("");

  const [annualDeliveryEnabled, setAnnualDeliveryEnabled] = useState(false);
  const [annualDeliveryMonth, setAnnualDeliveryMonth] = useState("1");
  const [annualDeliveryDay, setAnnualDeliveryDay] = useState("1");
  const [annualDeliveryHour, setAnnualDeliveryHour] = useState("8");
  const [annualDeliveryMinute, setAnnualDeliveryMinute] = useState("0");
  const [annualDeliveryEmailEnabled, setAnnualDeliveryEmailEnabled] = useState(true);
  const [annualDeliveryWhatsappEnabled, setAnnualDeliveryWhatsappEnabled] = useState(false);

  const [recipientSearch, setRecipientSearch] = useState("");
  const [selectedRecipientUserId, setSelectedRecipientUserId] = useState("");
  const [recipientWhatsapp, setRecipientWhatsapp] = useState("");
  const [recipientWhatsappConsentSource, setRecipientWhatsappConsentSource] = useState<"USER_VERBAL" | "USER_WRITTEN" | "USER_WEBSITE" | "">("");
  const [recipientConsentSourceById, setRecipientConsentSourceById] = useState<Record<string, "USER_VERBAL" | "USER_WRITTEN" | "USER_WEBSITE" | "">>({});
  const [recipientMessage, setRecipientMessage] = useState("");

  const canViewReports = hasPermission(user, "reports.view");
  const canViewExpenses = hasPermission(user, "expenses.view");
  const canCreateExpense = hasPermission(user, "expenses.manage");
  const canApproveExpense = hasPermission(user, "expenses.approve");
  const canRecognizeExpense = hasPermission(user, "expenses.recognize");
  const canVoidExpense = hasPermission(user, "expenses.void");
  const canManageReports = hasPermission(user, "reports.manage");

  useEffect(() => {
    let cancelled = false;

    if (!accessToken) {
      return;
    }

    setPermissionsRefreshing(true);

    getCurrentUser(accessToken)
      .then((currentUser) => {
        if (!cancelled) {
          setUser(currentUser);
        }
      })
      .catch(() => {
        // Keep the existing session if the refresh cannot be completed.
        // Server-side authorization remains authoritative.
      })
      .finally(() => {
        if (!cancelled) {
          setPermissionsRefreshing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, setUser]);

  const statementQuery = useQuery({
    queryKey: ["finance", "statement", businessId, userId, activeBranchId, from, to],
enabled: Boolean(accessToken && businessId && userId && activeBranchId && canViewReports && !permissionsRefreshing),
    queryFn: () =>
      getFinancialStatement(
        { from, to },
        { accessToken },
        activeBranchId,
      ),
  });

  const businessBrandingQuery = useQuery({
    queryKey: ["finance", "business-branding", businessId, activeBranchId],
    queryFn: () => getBusinessBranding({ accessToken }, activeBranchId),
    enabled: Boolean(accessToken && businessId && activeBranchId && canViewReports && !permissionsRefreshing),
  });

  const expensesQuery = useQuery({
    queryKey: ["finance", "expenses", businessId, userId, activeBranchId, expenseFilterCategory, status, expenseFrom, expenseTo],
enabled: Boolean(accessToken && businessId && userId && activeBranchId && canViewExpenses && !permissionsRefreshing),
    queryFn: () =>
      listExpenses(
        {
          category: expenseFilterCategory || undefined,
          status: status || undefined,
          from: expenseFrom || undefined,
          to: expenseTo || undefined,
        },
        { accessToken },
        activeBranchId,
      ),
  });

  const statementExpensesQuery = useQuery({
    queryKey: ["finance", "statement-expenses", businessId, userId, activeBranchId],
    queryFn: () => listExpenses({ status: "APPROVED" }, { accessToken }, activeBranchId),
    enabled: Boolean(accessToken && businessId && userId && activeBranchId && canViewReports && canViewExpenses && !permissionsRefreshing),
  });

  const deliveryConfigQuery = useQuery({
    queryKey: ["finance", "delivery-config", businessId, userId],
enabled: Boolean(accessToken && businessId && userId && canViewReports && !permissionsRefreshing),
    queryFn: () => getFinancialStatementConfig({ accessToken }),
  });

  const deliveryRecipientsQuery = useQuery({
    queryKey: ["finance", "delivery-recipients", businessId, userId],
enabled: Boolean(accessToken && businessId && userId && canViewReports && !permissionsRefreshing),
    queryFn: () => listFinancialStatementRecipients({ accessToken }),
  });

  const recipientUsersQuery = useQuery({
    queryKey: ["finance", "delivery-users", businessId, userId, recipientSearch],
enabled: Boolean(accessToken && businessId && userId && canManageReports && !permissionsRefreshing),
    queryFn: () =>
      listUsers({
        accessToken: accessToken as string,
        status: "active",
        search: recipientSearch,
      }),
  });

  const invalidateFinance = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["finance", "statement"] }),
      queryClient.invalidateQueries({ queryKey: ["finance", "expenses"] }),
      queryClient.invalidateQueries({ queryKey: ["finance", "statement-expenses"] }),
    ]);
  };

  const deliveryConfigMutation = useMutation({
    mutationFn: () => {
      if (
        deliveryEnabled &&
        !deliveryEmailEnabled &&
        !deliveryWhatsappEnabled
      ) {
        throw new Error(
          "At least one delivery channel must be enabled when statements are enabled.",
        );
      }

      if (
        annualDeliveryEnabled &&
        !annualDeliveryEmailEnabled &&
        !annualDeliveryWhatsappEnabled
      ) {
        throw new Error(
          "At least one annual delivery channel must be enabled when annual statements are enabled.",
        );
      }

      return updateFinancialStatementConfig(
        {
          enabled: deliveryEnabled,
          dayOfMonth: Number(deliveryDay),
          hour: Number(deliveryHour),
          minute: Number(deliveryMinute),
          emailEnabled: deliveryEmailEnabled,
          whatsappEnabled: deliveryWhatsappEnabled,
          dailyEnabled: false,
          dailyHour: 8,
          dailyMinute: 0,
          dailyEmailEnabled: true,
          dailyWhatsappEnabled: false,
          annualEnabled: annualDeliveryEnabled,
          annualMonth: Number(annualDeliveryMonth),
          annualDayOfMonth: Number(annualDeliveryDay),
          annualHour: Number(annualDeliveryHour),
          annualMinute: Number(annualDeliveryMinute),
          annualEmailEnabled: annualDeliveryEmailEnabled,
          annualWhatsappEnabled: annualDeliveryWhatsappEnabled,
        },
        { accessToken },
      );
    },
    onSuccess: async (config: FinancialStatementConfig) => {
      setDeliveryEnabled(config.enabled);
      setDeliveryDay(String(config.dayOfMonth));
      setDeliveryHour(String(config.hour));
      setDeliveryMinute(String(config.minute));
      setDeliveryEmailEnabled(config.emailEnabled);
      setDeliveryWhatsappEnabled(config.whatsappEnabled);
      setAnnualDeliveryEnabled(config.annualEnabled);
      setAnnualDeliveryMonth(String(config.annualMonth));
      setAnnualDeliveryDay(String(config.annualDayOfMonth));
      setAnnualDeliveryHour(String(config.annualHour));
      setAnnualDeliveryMinute(String(config.annualMinute));
      setAnnualDeliveryEmailEnabled(config.annualEmailEnabled);
      setAnnualDeliveryWhatsappEnabled(config.annualWhatsappEnabled);
      setDeliveryMessage("Delivery settings saved.");
      await queryClient.invalidateQueries({
        queryKey: ["finance", "delivery-config"],
      });
    },
    onError: (error) => {
      setDeliveryMessage(
        error instanceof Error
          ? error.message
          : "Failed to save delivery settings.",
      );
    },
  });

  const sendStatementNowMutation = useMutation({
    mutationFn: () => sendFinancialStatementNow({ from, to }, { accessToken }),
    onSuccess: (result) => {
      setStatementDeliveryMessage(
        result.submitted > 0
          ? "Business-wide financial statement: " + result.submitted + (result.submitted === 1 ? " delivery submitted." : " deliveries submitted.") + (result.failed ? " " + result.failed + " delivery attempt(s) failed." : "")
          : result.failed > 0
            ? result.failed + " financial statement delivery attempt(s) could not be submitted."
            : result.recipients === 0
              ? "No enabled recipients have an email address or a consented WhatsApp number."
              : "No new delivery was submitted. The recipients may already have this statement or its retry policy may prevent another attempt.",
      );
    },
    onError: (error) => {
      setStatementDeliveryMessage(error instanceof ApiError ? error.message : "The financial statement could not be delivered.");
    },
  });

  const createRecipientMutation = useMutation({
    mutationFn: () => {
      if (!selectedRecipientUserId) {
        throw new Error("Select a user to add as a recipient.");
      }

      if (
        recipientWhatsapp &&
        !/^\+[1-9]\d{7,14}$/.test(recipientWhatsapp)
      ) {
        throw new Error(
          "WhatsApp number must use E.164 format, for example +2348012345678.",
        );
      }

      if (recipientWhatsapp && !recipientWhatsappConsentSource) {
        throw new Error("Record the recipient's explicit WhatsApp consent before adding this number.");
      }

      return createFinancialStatementRecipient(
        {
          userId: selectedRecipientUserId,
          ...(recipientWhatsapp
            ? { whatsappNumber: recipientWhatsapp, whatsappOptInSource: recipientWhatsappConsentSource as "USER_VERBAL" | "USER_WRITTEN" | "USER_WEBSITE" }
            : {}),
        },
        { accessToken },
      );
    },
    onSuccess: async () => {
      setSelectedRecipientUserId("");
      setRecipientWhatsapp("");
      setRecipientWhatsappConsentSource("");
      setRecipientMessage("Recipient added.");
      await queryClient.invalidateQueries({
        queryKey: ["finance", "delivery-recipients"],
      });
    },
    onError: (error) => {
      setRecipientMessage(
        error instanceof Error ? error.message : "Failed to add recipient.",
      );
    },
  });

  const updateRecipientMutation = useMutation({
    mutationFn: ({
      recipientId,
      whatsappNumber,
      enabled,
      whatsappOptInSource,
    }: {
      recipientId: string;
      whatsappNumber?: string | null;
      whatsappOptInSource?: "USER_VERBAL" | "USER_WRITTEN" | "USER_WEBSITE";
      enabled?: boolean;
    }) =>
      updateFinancialStatementRecipient(
        recipientId,
        {
          ...(whatsappNumber !== undefined ? { whatsappNumber } : {}),
          ...(whatsappOptInSource !== undefined ? { whatsappOptInSource } : {}),
          ...(enabled !== undefined ? { enabled } : {}),
        },
        { accessToken },
      ),
    onSuccess: async () => {
      setRecipientMessage("Recipient updated.");
      await queryClient.invalidateQueries({
        queryKey: ["finance", "delivery-recipients"],
      });
    },
    onError: (error) => {
      setRecipientMessage(
        error instanceof Error
          ? error.message
          : "Failed to update recipient.",
      );
    },
  });

  const removeRecipientMutation = useMutation({
    mutationFn: (recipientId: string) =>
      removeFinancialStatementRecipient(recipientId, { accessToken }),
    onSuccess: async () => {
      setRecipientMessage("Recipient removed.");
      await queryClient.invalidateQueries({
        queryKey: ["finance", "delivery-recipients"],
      });
    },
    onError: (error) => {
      setRecipientMessage(
        error instanceof Error
          ? error.message
          : "Failed to remove recipient.",
      );
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createExpense(
        {
          category: newExpenseCategory || "OTHER",
          description: description.trim(),
          amount: Number(amount),
          incurredAt,
          reference: reference.trim() || undefined,
          note: note.trim() || undefined,
        },
        { accessToken },
        activeBranchId,
      ),
    onSuccess: async () => {
      setDescription("");
      setAmount("");
      setReference("");
      setNote("");
      setActionError("");
      await invalidateFinance();
    },
    onError: (error) => {
      setActionError(
        error instanceof Error ? error.message : "Failed to create expense.",
      );
    },
  });

  const expenseAction = async (
    action: () => Promise<unknown>,
    successMessage?: string,
  ) => {
    try {
      setActionError("");
      await action();
      await invalidateFinance();
      if (successMessage) {
        setActionError(successMessage);
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "The expense action failed.",
      );
    }
  };

  const statement = statementQuery.data;
  const businessBranding = businessBrandingQuery.data;
  const expenses = expensesQuery.data ?? [];
  const unpaidRecognizedExpenses = (statementExpensesQuery.data ?? []).filter((expense) => {
    if (expense.status !== "APPROVED" || !expense.recognizedAt || expense.paidAt) return false;
    const recognizedDate = expense.recognizedAt.slice(0, 10);
    return recognizedDate >= from && recognizedDate <= to;
  });
  const grossInvoiced = statement?.detail.invoices.reduce(
    (sum, invoice) => sum + (Number.isFinite(invoice.amount) ? invoice.amount : 0),
    0,
  ) ?? 0;
  const customerAccountCredits = statement?.detail.payments
    .filter((payment) => payment.source === "CUSTOMER_ACCOUNT_CREDIT")
    .reduce((sum, payment) => sum + payment.amount, 0) ?? 0;
  const directInvoicePayments = Math.max((statement?.revenue.grossPaymentsReceived ?? 0) - customerAccountCredits, 0);
  const deliveryConfig = deliveryConfigQuery.data;
  const deliveryRecipients = deliveryRecipientsQuery.data ?? [];
  const recipientUsers = recipientUsersQuery.data ?? [];

  useLayoutEffect(() => {
    if (!deliveryConfig || deliveryConfigMutation.isPending) {
      return;
    }

    setDeliveryEnabled(deliveryConfig.enabled);
    setDeliveryDay(String(deliveryConfig.dayOfMonth));
    setDeliveryHour(String(deliveryConfig.hour));
    setDeliveryMinute(String(deliveryConfig.minute));
    setDeliveryEmailEnabled(deliveryConfig.emailEnabled);
    setDeliveryWhatsappEnabled(deliveryConfig.whatsappEnabled);
    setAnnualDeliveryEnabled(deliveryConfig.annualEnabled);
    setAnnualDeliveryMonth(String(deliveryConfig.annualMonth));
    setAnnualDeliveryDay(String(deliveryConfig.annualDayOfMonth));
    setAnnualDeliveryHour(String(deliveryConfig.annualHour));
    setAnnualDeliveryMinute(String(deliveryConfig.annualMinute));
    setAnnualDeliveryEmailEnabled(deliveryConfig.annualEmailEnabled);
    setAnnualDeliveryWhatsappEnabled(deliveryConfig.annualWhatsappEnabled);
  }, [deliveryConfig, deliveryConfigMutation.isPending]);

  useLayoutEffect(() => {
    setRecipientSearch("");
    setSelectedRecipientUserId("");
    setRecipientWhatsapp("");
    setRecipientWhatsappConsentSource("");
    setRecipientConsentSourceById({});
    setRecipientMessage("");
    setDeliveryMessage("");
    setActionError("");
  }, [businessId, userId]);

  useLayoutEffect(() => {
    setNewExpenseCategory("");
    setExpenseFilterCategory("");
    setExpenseMonth("");
    setExpenseFrom("");
    setExpenseTo("");
    setStatus("");
    setDescription("");
    setAmount("");
    setIncurredAt(dateInputValue(new Date()));
    setReference("");
    setNote("");
    setActionError("");
  }, [businessId, userId, activeBranchId]);

  if (!canViewReports && !canViewExpenses) {
    return (
      <main className="page-container finance-page">
        <h1>Finance</h1>
        <p>You do not have permission to view financial information.</p>
      </main>
    );
  }

  return (
    <main className="page-container finance-page">
      <header>
        <h1>Finance</h1>
        <p>
          Cash received, refunds, paid expenses, and financial performance for
          the selected branch.
        </p>
        {businessBranding && (
          <div className="finance-business-branding">
            {businessBranding.logoUrl && (
              <img src={businessBranding.logoUrl} alt={`${businessBranding.name} logo`} />
            )}
            <div>
              <strong>{businessBranding.name}</strong>
              <span>{[businessBranding.address, businessBranding.phone, businessBranding.email].filter(Boolean).join(" · ")}</span>
            </div>
          </div>
        )}
      </header>

      <section className="finance-section finance-period-section" aria-labelledby="finance-period-heading">
        <h2 id="finance-period-heading">Statement period</h2>
        <div className="finance-period-presets">
          <button type="button" onClick={() => { setFrom(startOfCurrentMonth()); setTo(dateInputValue(new Date())); }}>This month</button>
          <button type="button" onClick={() => { setFrom(startOfCurrentYear()); setTo(dateInputValue(new Date())); }}>This year</button>
          <span>Choose a custom date range below.</span>
        </div>
        <div>
          <label>
            From{" "}
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>{" "}
          <label>
            To{" "}
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
        </div>
      </section>

      {statementQuery.isLoading && <p>Loading financial statement…</p>}
      {statementQuery.error instanceof Error && (
        <p role="alert">{statementQuery.error.message}</p>
      )}

      {statement && canViewReports && (
        <section className="finance-section finance-statement-section" aria-labelledby="finance-statement-heading">
          <h2 id="finance-statement-heading">Cash-basis financial statement</h2>
          <p>Period: {formatDate(statement.period.from)} to {formatDate(statement.period.to)}</p>
          <div className="finance-table-wrap">
            <table className="finance-table">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>Payments received</th>
                  <td>{formatMoney(statement.revenue.grossPaymentsReceived)}</td>
                </tr>
                <tr>
                  <th>Refunds paid</th>
                  <td>({formatMoney(statement.revenue.refunds)})</td>
                </tr>
                <tr>
                  <th>Net revenue</th>
                  <td><strong>{formatMoney(statement.revenue.netRevenue)}</strong></td>
                </tr>
                <tr>
                  <th colSpan={2}>Expenses</th>
                </tr>
                {Object.entries(statement.expenses.byCategory).length === 0 ? (
                  <tr><td colSpan={2}>No paid expenses in this period.</td></tr>
                ) : (
                  Object.entries(statement.expenses.byCategory).map(([category, amount]) => (
                    <tr key={category}>
                      <td>{label(category)}</td>
                      <td>{formatMoney(amount)}</td>
                    </tr>
                  ))
                )}
                <tr>
                  <th>Total expenses</th>
                  <td><strong>{formatMoney(statement.expenses.total)}</strong></td>
                </tr>
                <tr>
                  <th>Profit / Loss</th>
                  <td><strong>{formatMoney(statement.profitOrLoss.amount)} ({label(statement.profitOrLoss.type)})</strong></td>
                </tr>
                <tr className="finance-total-outstanding">
                  <th>TOTAL OUTSTANDING INVOICES</th>
                  <td><strong>{formatMoney(statement.totalOutstandingInvoices)}</strong></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="finance-statement-note">
            Gross invoiced is the value of invoices issued in this period. Revenue is recognised when payment is received. Drop-off / Received Order value is operational information, not revenue.
            Payments received include customer account credits. Those credits are shown separately and do not reduce invoice balances until applied to an invoice. Outstanding invoices show unpaid customer balances as at the end of this reporting period and are not deducted from profit or loss.
          </p>
          <section aria-labelledby="paid-expense-details-heading">
            <h3 id="paid-expense-details-heading">Paid expense and payroll details</h3>
            <table className="finance-table">
              <thead><tr><th>Type</th><th>Description</th><th>Category</th><th>Paid / period date</th><th>Amount</th></tr></thead>
              <tbody>
                {statement.detail.recognizedExpenses.map((expense) => (
                  <tr key={expense.id}>
                    <td>Paid expense</td>
                    <td>{expense.description || label(expense.category)}</td>
                    <td>{label(expense.category)}</td>
                    <td>{formatDateTime(expense.paidAt)}</td>
                    <td>{formatMoney(expense.amount)}</td>
                  </tr>
                ))}
                {statement.detail.finalizedPayroll.map((payroll) => (
                  <tr key={payroll.id}>
                    <td>Payroll</td>
                    <td>Salary — {payroll.employeeId}</td>
                    <td>Salary</td>
                    <td>{formatDateTime(payroll.periodStart)}</td>
                    <td>{formatMoney(payroll.grossPay)}</td>
                  </tr>
                ))}
                {statement.detail.recognizedExpenses.length === 0 && statement.detail.finalizedPayroll.length === 0 && (
                  <tr><td colSpan={5}>No paid expenses or payroll disbursements in this period.</td></tr>
                )}
                <tr>
                  <th colSpan={4}>Total expenses included in cash-basis statement</th>
                  <td><strong>{formatMoney(statement.expenses.total)}</strong></td>
                </tr>
              </tbody>
            </table>
          </section>
          {canViewExpenses && unpaidRecognizedExpenses.length > 0 && (
            <section aria-labelledby="recognized-unpaid-expenses-heading">
              <h3 id="recognized-unpaid-expenses-heading">Approved and recognized expenses not yet marked paid</h3>
              <p>These expenses are shown for completeness but are excluded from the cash-basis expense total until they are confirmed as paid.</p>
              <table className="finance-table">
                <thead><tr><th>Description</th><th>Category</th><th>Recognized</th><th>Amount</th></tr></thead>
                <tbody>
                  {unpaidRecognizedExpenses.map((expense) => (
                    <tr key={expense.id}>
                      <td>{expense.description}</td>
                      <td>{label(expense.category)}</td>
                      <td>{formatDateTime(expense.recognizedAt)}</td>
                      <td>{formatMoney(expense.amount)}</td>
                    </tr>
                  ))}
                  <tr>
                    <th colSpan={3}>Recognized but unpaid total</th>
                    <td><strong>{formatMoney(unpaidRecognizedExpenses.reduce((sum, expense) => sum + expense.amount, 0))}</strong></td>
                  </tr>
                </tbody>
              </table>
            </section>
          )}
        </section>
      )}

      {statement && canViewReports && (
        <section className="finance-section finance-overview-section" aria-labelledby="finance-overview-heading">
          <h2 id="finance-overview-heading">Financial overview</h2>

          <div className="finance-kpi-grid">
            <article className="finance-kpi finance-kpi-revenue">
              <h3>Gross invoiced</h3>
              <strong>{formatMoney(grossInvoiced)}</strong>
            </article>

            <article className="finance-kpi finance-kpi-revenue">
              <h3>Payments received</h3>
              <strong>{formatMoney(statement.revenue.grossPaymentsReceived)}</strong>
              <small>{formatMoney(directInvoicePayments)} direct invoice payments</small>
            </article>

            <article className="finance-kpi finance-kpi-revenue">
              <h3>Customer account credits</h3>
              <strong>{formatMoney(customerAccountCredits)}</strong>
              <small>Included in payments received; not applied to invoice balances</small>
            </article>

            <article className="finance-kpi finance-kpi-refunds">
              <h3>Refunds paid</h3>
              <strong>{formatMoney(statement.revenue.refunds)}</strong>
            </article>

            <article className="finance-kpi finance-kpi-net">
              <h3>Net revenue</h3>
              <strong>{formatMoney(statement.revenue.netRevenue)}</strong>
            </article>

            <article className="finance-kpi finance-kpi-expenses">
              <h3>Total expenses</h3>
              <strong>{formatMoney(statement.expenses.total)}</strong>
            </article>

            <article className="finance-kpi finance-kpi-profit">
              <h3>Profit / Loss</h3>
              <strong>
                {formatMoney(statement.profitOrLoss.amount)}{" "}
                {label(statement.profitOrLoss.type)}
              </strong>
            </article>

            <article className="finance-kpi finance-kpi-outstanding">
              <h3>Total outstanding invoices</h3>
              <strong>{formatMoney(statement.totalOutstandingInvoices)}</strong>
            </article>
          </div>

          <p>
            Period: {formatDate(statement.period.from)} to{" "}
            {formatDate(statement.period.to)}
          </p>
          <button
            type="button"
            onClick={() => exportFinancialStatement(statement, businessBranding, from, to, unpaidRecognizedExpenses)}
          >
            Download financial statement
          </button>
          <p role="note">Instant delivery sends the business-wide statement to enabled recipients through the configured email and consented WhatsApp channels across all branches. The statement shown above remains scoped to the selected branch.</p>
          {canManageReports && (
            <button
              type="button"
              disabled={sendStatementNowMutation.isPending || !from || !to || from > to}
              onClick={() => {
                setStatementDeliveryMessage("");
                sendStatementNowMutation.mutate();
              }}
            >
              {sendStatementNowMutation.isPending ? "Sending…" : "Send financial statement now"}
            </button>
          )}
          {statementDeliveryMessage && <p role="status">{statementDeliveryMessage}</p>}
        </section>
      )}

      {canViewReports && (
        <section className="finance-section finance-delivery-section" aria-labelledby="financial-statement-delivery-heading">
          <h2 id="financial-statement-delivery-heading">
            Automatic financial statement delivery
          </h2>

          {deliveryConfigQuery.isLoading && (
            <p>Loading delivery settings…</p>
          )}

          {deliveryConfigQuery.error instanceof Error && (
            <p role="alert">{deliveryConfigQuery.error.message}</p>
          )}

          {deliveryConfig && (
            <>
              <div className="finance-delivery-guidance" role="note">
                <strong>WhatsApp delivery requirements</strong>
                <p>Connect the business WhatsApp number, select an approved staff-report template under Communications, and record consent for every recipient.</p>
                <p>All delivery times use the business timezone.</p>
              </div>
              <form
                className="finance-delivery-form"
                onSubmit={(event) => {
                  event.preventDefault();

                  if (
                    deliveryEnabled &&
                    !deliveryEmailEnabled &&
                    !deliveryWhatsappEnabled
                  ) {
                    setDeliveryMessage(
                      "At least one delivery channel must be enabled when statements are enabled.",
                    );
                    return;
                  }

                  const day = Number(deliveryDay);
                  const hour = Number(deliveryHour);
                  const minute = Number(deliveryMinute);

                  if (
                    !Number.isInteger(day) ||
                    day < 1 ||
                    day > 28 ||
                    !Number.isInteger(hour) ||
                    hour < 0 ||
                    hour > 23 ||
                    !Number.isInteger(minute) ||
                    minute < 0 ||
                    minute > 59
                  ) {
                    setDeliveryMessage(
                      "Enter a valid schedule: day 1–28, hour 0–23, and minute 0–59.",
                    );
                    return;
                  }

                  deliveryConfigMutation.mutate();
                }}
              >
                <div className="finance-delivery-schedule-grid">
                  <section className="finance-delivery-card" aria-labelledby="monthly-statement-delivery-heading">
                    <div className="finance-delivery-card-heading">
                      <span className="finance-delivery-step" aria-hidden="true">01</span>
                      <div>
                        <h3 id="monthly-statement-delivery-heading">Monthly statement</h3>
                        <p>Send the previous calendar month to enabled recipients on your chosen day and time.</p>
                      </div>
                    </div>
                <p>
                  <label>
                    <input
                      type="checkbox"
                      checked={deliveryEnabled}
                      disabled={!canManageReports}
                      onChange={(event) =>
                        setDeliveryEnabled(event.target.checked)
                      }
                    />{" "}
                    Automatically send the monthly financial statement
                  </label>
                </p>

                <p>
                  The statement is generated for the previous month and
                  delivered to enabled recipients on the scheduled day.
                </p>

                <p>
                  <label>
                    Day of month{" "}
                    <input
                      type="number"
                      min="1"
                      max="28"
                      value={deliveryDay}
                      disabled={!canManageReports}
                      onChange={(event) =>
                        setDeliveryDay(event.target.value)
                      }
                    />
                  </label>
                </p>

                <p>
                  <label>
                    Hour{" "}
                    <input
                      type="number"
                      min="0"
                      max="23"
                      value={deliveryHour}
                      disabled={!canManageReports}
                      onChange={(event) =>
                        setDeliveryHour(event.target.value)
                      }
                    />
                  </label>{" "}
                  <label>
                    Minute{" "}
                    <input
                      type="number"
                      min="0"
                      max="59"
                      value={deliveryMinute}
                      disabled={!canManageReports}
                      onFocus={(event) => {
                        if (event.currentTarget.value === "0") {
                          event.currentTarget.select();
                        }
                      }}
                      onChange={(event) =>
                        setDeliveryMinute(event.target.value)
                      }
                    />
                  </label>
                </p>

                <fieldset disabled={!canManageReports}>
                  <legend>Delivery channels</legend>

                  <p>
                    <label>
                      <input
                        type="checkbox"
                        checked={deliveryEmailEnabled}
                        onChange={(event) =>
                          setDeliveryEmailEnabled(event.target.checked)
                        }
                      />{" "}
                      Email
                    </label>
                  </p>

                  <p>
                    <label>
                      <input
                        type="checkbox"
                        checked={deliveryWhatsappEnabled}
                        onChange={(event) =>
                          setDeliveryWhatsappEnabled(event.target.checked)
                        }
                      />{" "}
                      WhatsApp
                    </label>
                  </p>
                </fieldset>
                  </section>
                  <section className="finance-delivery-card" aria-labelledby="annual-statement-delivery-heading">
                    <div className="finance-delivery-card-heading">
                      <span className="finance-delivery-step" aria-hidden="true">02</span>
                      <div>
                        <h3 id="annual-statement-delivery-heading">Annual statement</h3>
                        <p>Send the previous calendar year’s statement across all branches at your chosen local business date and time.</p>
                      </div>
                    </div>
                <p>
                  <label>
                    <input
                      type="checkbox"
                      checked={annualDeliveryEnabled}
                      disabled={!canManageReports}
                      onChange={(event) => setAnnualDeliveryEnabled(event.target.checked)}
                    />{" "}
                    Automatically send the previous calendar year’s financial statement
                  </label>
                </p>
                <p>
                  Choose the local business date and time for annual delivery.
                  The report covers the previous calendar year across all branches.
                </p>
                <p>
                  <label>
                    <span>Annual month</span>{" "}
                    <input aria-label="Annual month" type="number" min="1" max="12"
                      value={annualDeliveryMonth} disabled={!canManageReports}
                      onChange={(event) => setAnnualDeliveryMonth(event.target.value)} />
                  </label>{" "}
                  <label>
                    <span>Annual day</span>{" "}
                    <input aria-label="Annual day" type="number" min="1" max="28"
                      value={annualDeliveryDay} disabled={!canManageReports}
                      onChange={(event) => setAnnualDeliveryDay(event.target.value)} />
                  </label>
                </p>
                <p>
                  <label>
                    <span>Annual hour</span>{" "}
                    <input aria-label="Annual hour" type="number" min="0" max="23"
                      value={annualDeliveryHour} disabled={!canManageReports}
                      onChange={(event) => setAnnualDeliveryHour(event.target.value)} />
                  </label>{" "}
                  <label>
                    <span>Annual minute</span>{" "}
                    <input aria-label="Annual minute" type="number" min="0" max="59"
                      value={annualDeliveryMinute} disabled={!canManageReports}
                      onChange={(event) => setAnnualDeliveryMinute(event.target.value)} />
                  </label>
                </p>
                <fieldset disabled={!canManageReports}>
                  <legend>Annual delivery channels</legend>
                  <p>
                    <label>
                      <input type="checkbox" checked={annualDeliveryEmailEnabled}
                        aria-label="Annual Email"
                        onChange={(event) => setAnnualDeliveryEmailEnabled(event.target.checked)} />{" "}
                      Email
                    </label>
                  </p>
                  <p>
                    <label>
                      <input type="checkbox" checked={annualDeliveryWhatsappEnabled}
                        aria-label="Annual WhatsApp"
                        onChange={(event) => setAnnualDeliveryWhatsappEnabled(event.target.checked)} />{" "}
                      WhatsApp
                    </label>
                  </p>
                </fieldset>
                  </section>
                </div>

                <div className="finance-delivery-actions">
                {canManageReports && (
                  <button
                    className="finance-delivery-save"
                    type="submit"
                    disabled={deliveryConfigMutation.isPending}
                  >
                    {deliveryConfigMutation.isPending
                      ? "Saving…"
                      : "Save delivery settings"}
                  </button>
                )}
                </div>
              </form>

              {deliveryMessage && <p className="finance-delivery-feedback" role="status">{deliveryMessage}</p>}
            </>
          )}

          <section className="finance-subsection finance-recipients-section" aria-labelledby="financial-statement-recipients-heading">
            <h3 id="financial-statement-recipients-heading">
              Authorized recipients
            </h3>

            <p>
              Only enabled recipients receive scheduled financial statements.
              The active Business Owner must remain a recipient.
            </p>
            <p role="note">Recording a recipient's consent does not enable statement WhatsApp delivery yet; an approved statement template is still required.</p>

            {canManageReports && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  createRecipientMutation.mutate();
                }}
              >
                <p>
                  <label>
                    Search active users{" "}
                    <input
                      value={recipientSearch}
                      onChange={(event) =>
                        setRecipientSearch(event.target.value)
                      }
                      placeholder="Name or email"
                    />
                  </label>
                </p>

                <p>
                  <label>
                    Recipient{" "}
                    <select
                      value={selectedRecipientUserId}
                      onChange={(event) =>
                        setSelectedRecipientUserId(event.target.value)
                      }
                      required
                    >
                      <option value="">Select a user</option>
                      {recipientUsers
                        .filter(
                          (candidate) =>
                            !deliveryRecipients.some(
                              (recipient) =>
                                recipient.userId === candidate.id,
                            ),
                        )
                        .map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.fullName} — {candidate.email}
                          </option>
                        ))}
                    </select>
                  </label>
                </p>

                <p>
                  <label>
                    WhatsApp number{" "}
                    <input
                      value={recipientWhatsapp}
                      onChange={(event) => {
                        const nextNumber = event.target.value;
                        if (nextNumber !== recipientWhatsapp) setRecipientWhatsappConsentSource("");
                        setRecipientWhatsapp(nextNumber);
                      }}
                      placeholder="+2348012345678"
                      inputMode="tel"
                    />
                  </label>
                </p>
                {recipientWhatsapp && (
                  <p>
                    <label>
                      How did this recipient consent to WhatsApp statements?{" "}
                      <select value={recipientWhatsappConsentSource} onChange={(event) => setRecipientWhatsappConsentSource(event.target.value as typeof recipientWhatsappConsentSource)} required>
                        <option value="">Select consent source</option>
                        <option value="USER_VERBAL">Verbal agreement</option>
                        <option value="USER_WRITTEN">Written agreement</option>
                        <option value="USER_WEBSITE">Website / online form</option>
                      </select>
                    </label>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={
                    createRecipientMutation.isPending ||
                    recipientUsersQuery.isLoading ||
                    !selectedRecipientUserId ||
                    !recipientUsers.some((candidate) => candidate.id === selectedRecipientUserId)
                  }
                >
                  {createRecipientMutation.isPending
                    ? "Adding…"
                    : "Add recipient"}
                </button>
              </form>
            )}

            {recipientUsersQuery.isLoading && canManageReports && (
              <p>Loading active users…</p>
            )}

            {deliveryRecipientsQuery.isLoading && (
              <p>Loading recipients…</p>
            )}

            {deliveryRecipientsQuery.error instanceof Error && (
              <p role="alert">{deliveryRecipientsQuery.error.message}</p>
            )}

            {deliveryRecipients.length === 0 ? (
              <p>No financial statement recipients configured.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>WhatsApp</th>
                    <th>WhatsApp consent</th>
                    <th>Status</th>
                    {canManageReports && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {deliveryRecipients.map((recipient) => {
                    const isActiveBusinessOwner =
                      recipient.user.role === "BUSINESS_OWNER" &&
                      recipient.user.isActive;

                    return (
                      <tr key={recipient.id}>
                        <td>{recipient.user.fullName}</td>
                        <td>{recipient.user.email}</td>
                        <td>{label(recipient.user.role)}</td>
                        <td>{recipient.whatsappNumber || "—"}</td>
                        <td>
                          {recipient.whatsappOptInAt && recipient.whatsappOptInSource ? "Recorded" : "Not recorded"}
                          {canManageReports && recipient.whatsappNumber && (
                            <div>
                              <select aria-label={`Consent source for ${recipient.user.fullName}`} value={recipientConsentSourceById[recipient.id] ?? ""} onChange={(event) => setRecipientConsentSourceById((current) => ({ ...current, [recipient.id]: event.target.value as "USER_VERBAL" | "USER_WRITTEN" | "USER_WEBSITE" | "" }))}>
                                <option value="">Select source</option>
                                <option value="USER_VERBAL">Verbal</option>
                                <option value="USER_WRITTEN">Written</option>
                                <option value="USER_WEBSITE">Website</option>
                              </select>
                              <button type="button" disabled={updateRecipientMutation.isPending || !recipientConsentSourceById[recipient.id]} onClick={() => updateRecipientMutation.mutate({ recipientId: recipient.id, whatsappOptInSource: recipientConsentSourceById[recipient.id] as "USER_VERBAL" | "USER_WRITTEN" | "USER_WEBSITE" })}>Record consent</button>
                            </div>
                          )}
                        </td>
                        <td>
                          {recipient.enabled ? "Enabled" : "Disabled"}
                        </td>

                        {canManageReports && (
                          <td>
                            <button
                              type="button"
                              disabled={
                                updateRecipientMutation.isPending ||
                                isActiveBusinessOwner
                              }
                              onClick={() =>
                                updateRecipientMutation.mutate({
                                  recipientId: recipient.id,
                                  enabled: !recipient.enabled,
                                })
                              }
                            >
                              {recipient.enabled ? "Disable" : "Enable"}
                            </button>{" "}

                            <button
                              type="button"
                              disabled={
                                removeRecipientMutation.isPending ||
                                isActiveBusinessOwner
                              }
                              onClick={() => {
                                const confirmed = window.confirm(
                                  `Remove ${recipient.user.fullName} as a financial statement recipient?`,
                                );

                                if (!confirmed) {
                                  return;
                                }

                                removeRecipientMutation.mutate(recipient.id);
                              }}
                            >
                              Remove
                            </button>

                            {isActiveBusinessOwner && (
                              <span>
                                {" "}
                                Business Owner must remain a recipient
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {recipientMessage && <p role="status">{recipientMessage}</p>}
          </section>
        </section>
      )}

      {canCreateExpense && (
        <section className="finance-section finance-record-section" aria-labelledby="create-expense-heading">
          <h2 id="create-expense-heading">Record expense</h2>

          <form
            onSubmit={(event) => {
              event.preventDefault();

              if (!description.trim() || !amount || Number(amount) <= 0) {
                setActionError(
                  "Enter a description and a valid positive amount.",
                );
                return;
              }

              createMutation.mutate();
            }}
          >
            <p>
              <label>
                Category{" "}
                <select
                  value={newExpenseCategory}
                  onChange={(event) =>
                    setNewExpenseCategory(
                      event.target.value as ExpenseCategory | "",
                    )
                  }
                >
                  <option value="">Other</option>
                  {EXPENSE_CATEGORIES.map((item) => (
                    <option key={item} value={item}>
                      {label(item)}
                    </option>
                  ))}
                </select>
              </label>
            </p>

            <p>
              <label>
                Description{" "}
                <input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={500}
                  required
                />
              </label>
            </p>

            <p>
              <label>
                Amount (NGN){" "}
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  required
                />
              </label>
            </p>

            <p>
              <label>
                Incurred date{" "}
                <input
                  type="date"
                  value={incurredAt}
                  onChange={(event) => setIncurredAt(event.target.value)}
                  required
                />
              </label>
            </p>

            <p>
              <label>
                Reference{" "}
                <input
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  maxLength={200}
                />
              </label>
            </p>

            <p>
              <label>
                Note{" "}
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={1000}
                />
              </label>
            </p>

            <button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Saving…" : "Record expense"}
            </button>
          </form>
        </section>
      )}

      {canViewExpenses && (
        <section className="finance-section finance-expenses-section" aria-labelledby="expense-management-heading">
          <h2 id="expense-management-heading">Expense management</h2>

          <div>
            <label>
              Category{" "}
              <select
                value={expenseFilterCategory}
                onChange={(event) =>
                  setExpenseFilterCategory(
                    event.target.value as ExpenseCategory | "",
                  )
                }
              >
                <option value="">All categories</option>
                {EXPENSE_CATEGORIES.map((item) => (
                  <option key={item} value={item}>
                    {label(item)}
                  </option>
                ))}
              </select>
            </label>{" "}
            <label>
              Month{" "}
              <input
                type="month"
                aria-label="Expense month"
                value={expenseMonth}
                onChange={(event) => {
                  const value = event.target.value;
                  setExpenseMonth(value);
                  if (value) {
                    const [year = 0, month = 0] = value.split("-").map(Number);
                    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
                    setExpenseFrom(`${value}-01`);
                    setExpenseTo(`${value}-${String(lastDay).padStart(2, "0")}`);
                  } else {
                    setExpenseFrom("");
                    setExpenseTo("");
                  }
                }}
              />
            </label>{" "}
            <label>
              From{" "}
              <input type="date" aria-label="Expense date from" value={expenseFrom} max={expenseTo || undefined} onChange={(event) => { setExpenseMonth(""); setExpenseFrom(event.target.value); }} />
            </label>{" "}
            <label>
              To{" "}
              <input type="date" aria-label="Expense date to" value={expenseTo} min={expenseFrom || undefined} onChange={(event) => { setExpenseMonth(""); setExpenseTo(event.target.value); }} />
            </label>{" "}
            {(expenseFrom || expenseTo) && <button type="button" onClick={() => { setExpenseMonth(""); setExpenseFrom(""); setExpenseTo(""); }}>Clear dates</button>}{" "}
            <label>
              Status{" "}
              <select
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as ExpenseStatus | "")
                }
              >
                <option value="">All statuses</option>
                <option value="PENDING">Pending</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
                <option value="VOID">Void</option>
              </select>
            </label>
          </div>

          {expensesQuery.isSuccess && (
            <p role="status">
              {expenses.length.toLocaleString()} expense(s) · Total: {formatMoney(expenses.reduce((sum, expense) => sum + expense.amount, 0))}
            </p>
          )}
          {expensesQuery.isLoading && <p>Loading expenses…</p>}

          {expensesQuery.error instanceof Error && (
            <p role="alert">{expensesQuery.error.message}</p>
          )}

          <div className="finance-table-wrap">
            <table className="finance-table finance-expense-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Description</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Paid</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {expenses.slice(0, 100).map((expense) => (
                <tr key={expense.id}>
                  <td>{formatDate(expense.incurredAt)}</td>
                  <td>{label(expense.category)}</td>
                  <td>{expense.description}</td>
                  <td>{formatMoney(expense.amount)}</td>
                  <td>{label(expense.status)}</td>
                  <td>{formatDateTime(expense.paidAt)}</td>
                  <td>
                    {expense.status === "PENDING" && canApproveExpense && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void expenseAction(() =>
                              approveExpense(
                                expense.id,
                                { accessToken },
                                activeBranchId,
                              ),
                            )
                          }
                        >
                          Approve
                        </button>{" "}
                        <button
                          type="button"
                          onClick={() => {
                            const reason = window.prompt(
                              "Optional rejection reason:",
                            );

                            void expenseAction(() =>
                              rejectExpense(
                                expense.id,
                                reason || undefined,
                                { accessToken },
                                activeBranchId,
                              ),
                            );
                          }}
                        >
                          Reject
                        </button>
                      </>
                    )}

                    {expense.status === "APPROVED" &&
                      !expense.paidAt &&
                      canRecognizeExpense && (
                        <button
                          type="button"
                          onClick={() =>
                            void expenseAction(() =>
                              recognizeExpense(
                                expense.id,
                                { accessToken },
                                activeBranchId,
                              ),
                              "Expense marked as paid and included in the cash-basis statement.",
                            )
                          }
                        >
                          Mark paid
                        </button>
                      )}

                    {expense.status !== "VOID" && canVoidExpense && (
                      <button
                        type="button"
                        onClick={() => {
                          const confirmed = window.confirm(
                            `Void this expense of ${formatMoney(expense.amount)}? This action cannot be undone.`,
                          );

                          if (!confirmed) {
                            return;
                          }

                          const reason = window.prompt(
                            "Reason for voiding this expense:",
                          );
                          if (reason === null) {
                            return;
                          }

                          const normalizedReason = reason.trim();
                          if (!normalizedReason) {
                            setActionError(
                              "A reason is required to void an expense.",
                            );
                            return;
                          }

                          setActionError("");

                          void expenseAction(() =>
                            voidExpense(
                              expense.id,
                              normalizedReason,
                              { accessToken },
                              activeBranchId,
                            ),
                          );
                        }}
                      >
                        Void
                      </button>
                    )}

                    {expense.status !== "PENDING" &&
                      expense.status !== "APPROVED" &&
                      expense.status !== "VOID" &&
                      !canVoidExpense && <span>—</span>}
                  </td>
                </tr>
              ))}

              {expenses.length === 0 && (
                <tr>
                  <td colSpan={7}>No expenses found.</td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        </section>
      )}

      {actionError && <p role="alert">{actionError}</p>}
    </main>
  );
}
