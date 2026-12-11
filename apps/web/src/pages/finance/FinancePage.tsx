import { useEffect, useLayoutEffect, useState } from "react";
import "./FinancePage.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseStatus,
  approveExpense,
  createExpense,
  getFinancialStatement,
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
} from "../../lib/finance-api.js";
import { hasPermission } from "../../lib/permissions.js";
import { getCurrentUser } from "../../lib/auth-api.js";
import { getBusinessBranding } from "../../lib/businesses-api.js";
import { ApiError, apiFetchBlob } from "../../lib/api-client.js";
import { listUsers } from "../../lib/users-api.js";
import { getAnnualReport } from "../../lib/reports-api.js";
import { useAuthStore } from "../../state/auth-store.js";

function safeBrandColor(value: string | null | undefined, fallback: string) {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function dateInputValue(date: Date): string {
  // Date inputs represent calendar dates, not UTC instants. Avoid converting
  // local midnight through toISOString(), which shifts the date backwards in
  // positive-offset business timezones such as Africa/Lagos.
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function startOfCurrentMonth(): string {
  const now = new Date();
  return dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1));
}

function parseScheduleInteger(value: string, label: string, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return parsed;
}

function formatDeliveryConfigError(error: unknown): string {
  if (error instanceof ApiError && error.status === 422 &&
    typeof error.details === "object" && error.details !== null) {
    const details = error.details as {
      fieldErrors?: Record<string, unknown>;
      formErrors?: unknown[];
    };
    const issues = [
      ...Object.entries(details.fieldErrors ?? {}).flatMap(([field, messages]) =>
        Array.isArray(messages)
          ? messages.filter((message): message is string => typeof message === "string")
            .map((message) => `${field}: ${message}`)
          : [],
      ),
      ...(details.formErrors ?? []).filter((message): message is string => typeof message === "string"),
    ];
    if (issues.length > 0) return `Validation failed — ${issues.join("; ")}`;
  }
  return error instanceof Error ? error.message : "Failed to save delivery settings.";
}

function formatMoney(amount: number): string {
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
  const [statementPeriodPreset, setStatementPeriodPreset] = useState<"monthly" | "annual" | "custom">("monthly");
  const [annualYear, setAnnualYear] = useState(String(new Date().getFullYear()));
  const [newExpenseCategory, setNewExpenseCategory] =
    useState<ExpenseCategory | "">("");
  const [expenseFilterCategory, setExpenseFilterCategory] =
    useState<ExpenseCategory | "">("");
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
  const [logoSrc, setLogoSrc] = useState<string | null>(null);

  const [deliveryEnabled, setDeliveryEnabled] = useState(true);
  const [deliveryDay, setDeliveryDay] = useState("1");
  const [deliveryHour, setDeliveryHour] = useState("8");
  const [deliveryMinute, setDeliveryMinute] = useState("0");
  const [deliveryEmailEnabled, setDeliveryEmailEnabled] = useState(true);
  const [deliveryWhatsappEnabled, setDeliveryWhatsappEnabled] = useState(false);
  const [deliveryMessage, setDeliveryMessage] = useState("");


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

  const businessBrandingQuery = useQuery({
    queryKey: ["business", "branding", activeBranchId],
    queryFn: () => getBusinessBranding({ accessToken }, activeBranchId),
    enabled: Boolean(accessToken && activeBranchId && canViewReports),
    staleTime: 5 * 60_000,
  });
  const branding = businessBrandingQuery.data;

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    if (!accessToken || !branding?.logoUrl) {
      setLogoSrc(null);
      return;
    }
    void apiFetchBlob("/businesses/logo", { accessToken, branchId: activeBranchId })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (cancelled) URL.revokeObjectURL(objectUrl);
        else setLogoSrc(objectUrl);
      })
      .catch(() => setLogoSrc(null));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [accessToken, activeBranchId, branding?.logoUrl]);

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

  const annualReportQuery = useQuery({
    queryKey: ["finance", "annual-statement", businessId, activeBranchId, annualYear],
    queryFn: () => getAnnualReport(Number(annualYear), { accessToken }, activeBranchId),
    enabled: Boolean(
      accessToken && businessId && activeBranchId && canViewReports &&
      !permissionsRefreshing && /^\d{4}$/.test(annualYear),
    ),
    staleTime: 60_000,
  });

  const expensesQuery = useQuery({
    queryKey: ["finance", "expenses", businessId, userId, activeBranchId, expenseFilterCategory, status],
enabled: Boolean(accessToken && businessId && userId && activeBranchId && canViewExpenses && !permissionsRefreshing),
    queryFn: () =>
      listExpenses(
        {
          category: expenseFilterCategory || undefined,
          status: status || undefined,
        },
        { accessToken },
        activeBranchId,
      ),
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

      // Validate the annual schedule independently from the monthly schedule.
      if (
        annualDeliveryEnabled &&
        !annualDeliveryEmailEnabled &&
        !annualDeliveryWhatsappEnabled
      ) {
        throw new Error(
          "At least one annual delivery channel must be enabled when annual statements are enabled.",
        );
      }

      const monthlyDay = parseScheduleInteger(deliveryDay, "Monthly day of month", 1, 28);
      const monthlyHour = parseScheduleInteger(deliveryHour, "Monthly hour", 0, 23);
      const monthlyMinute = parseScheduleInteger(deliveryMinute, "Monthly minute", 0, 59);
      const annualMonth = parseScheduleInteger(annualDeliveryMonth, "Annual month", 1, 12);
      const annualDay = parseScheduleInteger(annualDeliveryDay, "Annual day", 1, 28);
      const annualHour = parseScheduleInteger(annualDeliveryHour, "Annual hour", 0, 23);
      const annualMinute = parseScheduleInteger(annualDeliveryMinute, "Annual minute", 0, 59);

      return updateFinancialStatementConfig(
        {
          enabled: deliveryEnabled,
          dayOfMonth: monthlyDay,
          hour: monthlyHour,
          minute: monthlyMinute,
          emailEnabled: deliveryEmailEnabled,
          whatsappEnabled: false,
          annualEnabled: annualDeliveryEnabled,
          annualMonth,
          annualDayOfMonth: annualDay,
          annualHour,
          annualMinute,
          annualEmailEnabled: annualDeliveryEmailEnabled,
          annualWhatsappEnabled: false,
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
      setDeliveryWhatsappEnabled(false);
      setAnnualDeliveryEnabled(config.annualEnabled);
      setAnnualDeliveryMonth(String(config.annualMonth));
      setAnnualDeliveryDay(String(config.annualDayOfMonth));
      setAnnualDeliveryHour(String(config.annualHour));
      setAnnualDeliveryMinute(String(config.annualMinute));
      setAnnualDeliveryEmailEnabled(config.annualEmailEnabled);
      setAnnualDeliveryWhatsappEnabled(false);
      setDeliveryMessage("Delivery settings saved.");
      await queryClient.invalidateQueries({
        queryKey: ["finance", "delivery-config"],
      });
    },
    onError: (error) => {
      setDeliveryMessage(formatDeliveryConfigError(error));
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

  function selectStatementPeriod(period: "monthly" | "annual" | "custom") {
    setStatementPeriodPreset(period);
    if (period === "custom") return;
    const now = new Date();
    const end = dateInputValue(now);
    const start = period === "annual"
      ? dateInputValue(new Date(now.getFullYear(), 0, 1))
      : startOfCurrentMonth();
    setFrom(start);
    setTo(end);
  }

  const statement = statementQuery.data;
  const expenses = expensesQuery.data ?? [];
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
    setDeliveryWhatsappEnabled(false);
    setAnnualDeliveryEnabled(deliveryConfig.annualEnabled);
    setAnnualDeliveryMonth(String(deliveryConfig.annualMonth));
    setAnnualDeliveryDay(String(deliveryConfig.annualDayOfMonth));
    setAnnualDeliveryHour(String(deliveryConfig.annualHour));
    setAnnualDeliveryMinute(String(deliveryConfig.annualMinute));
    setAnnualDeliveryEmailEnabled(deliveryConfig.annualEmailEnabled);
    setAnnualDeliveryWhatsappEnabled(false);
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
      <header
        className="finance-brand-header"
        style={{
          backgroundColor: safeBrandColor(branding?.receiptBackgroundColor, "#ffffff"),
          color: safeBrandColor(branding?.receiptTextColor, "#111827"),
          borderTop: `5px solid ${safeBrandColor(branding?.receiptPrimaryColor, "#1f7a4d")}`,
          borderBottom: `2px solid ${safeBrandColor(branding?.receiptAccentColor, "#f59e0b")}`,
        }}
      >
        {logoSrc ? <img src={logoSrc} alt={`${branding?.name ?? "Business"} logo`} className="finance-brand-logo" /> : null}
        <div>
          <p className="finance-brand-name">{branding?.name ?? "Business"}</p>
          <h1>Financial Statements</h1>
          <p>{[branding?.address, branding?.phone, branding?.email, branding?.website].filter(Boolean).join(" · ")}</p>
        </div>
        <button className="finance-print-button" type="button" onClick={() => window.print()}>Print / Save PDF</button>
      </header>
      <p>Financial performance, recognized expenses, and expense approvals for the selected branch.</p>

      <section className="finance-section finance-period-section" aria-labelledby="finance-period-heading">
        <h2 id="finance-period-heading">Statement period</h2>
        <div role="group" aria-label="Financial statement period presets">
          <button type="button" aria-pressed={statementPeriodPreset === "monthly"} onClick={() => selectStatementPeriod("monthly")}>Monthly</button>
          <button type="button" aria-pressed={statementPeriodPreset === "annual"} onClick={() => selectStatementPeriod("annual")}>Annual</button>
          <button type="button" aria-pressed={statementPeriodPreset === "custom"} onClick={() => selectStatementPeriod("custom")}>Custom</button>
        </div>
        <div>
          <label>
            From{" "}
            <input
              type="date"
              value={from}
              onChange={(event) => { setStatementPeriodPreset("custom"); setFrom(event.target.value); }}
            />
          </label>{" "}
          <label>
            To{" "}
            <input
              type="date"
              value={to}
              onChange={(event) => { setStatementPeriodPreset("custom"); setTo(event.target.value); }}
            />
          </label>
        </div>
      </section>

      {statementQuery.isLoading && <p>Loading financial statement…</p>}
      {statementQuery.error instanceof Error && (
        <p role="alert">{statementQuery.error.message}</p>
      )}

      {statement && canViewReports && (
        <section className="finance-section finance-overview-section" aria-labelledby="finance-overview-heading">
          <h2 id="finance-overview-heading">Financial overview</h2>

          <div className="finance-kpi-grid">
            <article className="finance-kpi finance-kpi-revenue">
              <h3>Gross invoiced</h3>
              <strong>{formatMoney(statement.revenue.grossInvoiced)}</strong>
            </article>

            <article className="finance-kpi finance-kpi-refunds">
              <h3>Refunds</h3>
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
          </div>

          <p>
            Period: {formatDate(statement.period.from)} to{" "}
            {formatDate(statement.period.to)}
          </p>
        </section>
      )}

      {canViewReports && (
      <section className="finance-section finance-annual-report-section" aria-labelledby="finance-annual-report-heading">
        <h2 id="finance-annual-report-heading">Annual financial statement</h2>
        <label>
          Statement year
          <input type="number" min="2000" max="2100" value={annualYear} onChange={(event) => setAnnualYear(event.target.value)} />
        </label>
        {!activeBranchId && <p role="status">Select a branch to view its annual financial statement.</p>}
        {annualReportQuery.isLoading && <p>Loading annual financial statement…</p>}
        {annualReportQuery.isError && (
          <p role="alert">{annualReportQuery.error instanceof ApiError ? annualReportQuery.error.message : "Unable to load the annual financial statement."}</p>
        )}
        {annualReportQuery.data && (
          <>
            <p>{annualReportQuery.data.period.year} financial statement for the selected branch.</p>
            <div className="finance-kpi-grid">
              <article className="finance-kpi finance-kpi-revenue"><h3>Gross revenue</h3><strong>{formatMoney(annualReportQuery.data.revenue.grossInvoiced)}</strong></article>
              <article className="finance-kpi finance-kpi-refunds"><h3>Refunds</h3><strong>{formatMoney(annualReportQuery.data.revenue.refunds)}</strong></article>
              <article className="finance-kpi finance-kpi-net"><h3>Net revenue</h3><strong>{formatMoney(annualReportQuery.data.revenue.netRevenue)}</strong></article>
              <article className="finance-kpi finance-kpi-expenses"><h3>Total expenses</h3><strong>{formatMoney(annualReportQuery.data.expenses.total)}</strong></article>
              <article className="finance-kpi finance-kpi-profit"><h3>Profit / Loss</h3><strong>{formatMoney(annualReportQuery.data.profitOrLoss.amount)} {label(annualReportQuery.data.profitOrLoss.type)}</strong></article>
            </div>
            <h3>Annual collection</h3>
            <p>Invoices: {annualReportQuery.data.collection.annualInvoiceCount.toLocaleString()}</p>
            <p>Total invoice value: {formatMoney(annualReportQuery.data.collection.annualInvoiceAmount)}</p>
            <p>Applied to invoices: {formatMoney(annualReportQuery.data.collection.annualCollectedAmount)}</p>
            <p>Collection rate: {annualReportQuery.data.collection.collectionRate.toFixed(1)}%</p>
            <p>Year-end unpaid invoice balance: {formatMoney(annualReportQuery.data.collection.yearEndOutstandingAmount)}</p>
            <h3>Monthly financial trend</h3>
            <div className="finance-table-wrap">
              <table className="finance-table">
                <thead><tr><th>Month</th><th>Revenue</th><th>Expenses</th><th>Profit / Loss</th></tr></thead>
                <tbody>{annualReportQuery.data.monthlyTrend.map((month) => (
                  <tr key={month.month}><td>{month.month}</td><td>{formatMoney(month.netRevenue)}</td><td>{formatMoney(month.totalExpenses)}</td><td>{formatMoney(month.profitOrLoss)}</td></tr>
                ))}</tbody>
              </table>
            </div>
            <h3>Management insights</h3>
            <ul>{annualReportQuery.data.managementInsights.map((insight) => <li key={insight}>{insight}</li>)}</ul>
          </>
        )}
      </section>
      )}

      {statement && canViewReports && (
        <section className="finance-section finance-breakdown-section" aria-labelledby="finance-breakdown-heading">
          <h2 id="finance-breakdown-heading">Expense breakdown</h2>

          <div className="finance-table-wrap">
            <table className="finance-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(statement.expenses.byCategory).length === 0 ? (
                <tr>
                  <td colSpan={2}>No recognized expenses in this period.</td>
                </tr>
              ) : (
                Object.entries(statement.expenses.byCategory).map(
                  ([key, value]) => (
                    <tr key={key}>
                      <td>{label(key)}</td>
                      <td>{formatMoney(value)}</td>
                    </tr>
                  ),
                )
              )}
            </tbody>
            </table>
          </div>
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
              <p role="note">WhatsApp financial-statement delivery is temporarily unavailable until an approved staff statement-template workflow is implemented. Email delivery remains available.</p>
              <form
                noValidate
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

                  try {
                    parseScheduleInteger(deliveryDay, "Monthly day of month", 1, 28);
                    parseScheduleInteger(deliveryHour, "Monthly hour", 0, 23);
                    parseScheduleInteger(deliveryMinute, "Monthly minute", 0, 59);
                    parseScheduleInteger(annualDeliveryMonth, "Annual month", 1, 12);
                    parseScheduleInteger(annualDeliveryDay, "Annual day", 1, 28);
                    parseScheduleInteger(annualDeliveryHour, "Annual hour", 0, 23);
                    parseScheduleInteger(annualDeliveryMinute, "Annual minute", 0, 59);
                  } catch (error) {
                    setDeliveryMessage(formatDeliveryConfigError(error));
                    return;
                  }

                  deliveryConfigMutation.mutate();
                }}
              >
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
                        checked={false}
                        disabled
                        onChange={(event) =>
                          setDeliveryWhatsappEnabled(event.target.checked)
                        }
                      />{" "}
                      WhatsApp
                    </label>
                  </p>
                </fieldset>

                <hr />

                <h3>Annual financial statement delivery</h3>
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
                      <input type="checkbox" checked={false}
                        disabled
                        aria-label="Annual WhatsApp"
                        onChange={(event) => setAnnualDeliveryWhatsappEnabled(event.target.checked)} />{" "}
                      WhatsApp
                    </label>
                  </p>
                </fieldset>

                {canManageReports && (
                  <button
                    type="submit"
                    disabled={deliveryConfigMutation.isPending}
                  >
                    {deliveryConfigMutation.isPending
                      ? "Saving…"
                      : "Save delivery settings"}
                  </button>
                )}
              </form>

              {deliveryMessage && <p role="status">{deliveryMessage}</p>}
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
                <th>Recognized</th>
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
                  <td>{formatDateTime(expense.recognizedAt)}</td>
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
                      !expense.recognizedAt &&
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
                            )
                          }
                        >
                          Recognize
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
