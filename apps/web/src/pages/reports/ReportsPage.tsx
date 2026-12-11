import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import "./ReportsPage.css";
import { ApiError, apiFetchBlob } from "../../lib/api-client.js";
import { getBusinessBranding } from "../../lib/businesses-api.js";
import { getDashboardReport, getOperationalReportConfig, updateOperationalReportConfig, type OperationalReportConfig } from "../../lib/reports-api.js";
import { hasPermission } from "../../lib/permissions.js";
import { useAuthStore } from "../../state/auth-store.js";

function safeBrandColor(value: string | null | undefined, fallback: string) {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function formatMoney(value: number) {
  return `₦${value.toLocaleString()}`;
}

function formatDate(value: string | null) {
  if (!value) {
    return "All available data";
  }

  return new Date(value).toLocaleDateString();
}

function toDateInputValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function getToday() {
  return toDateInputValue(new Date());
}

function getFirstDayOfMonth() {
  const date = new Date();
  date.setDate(1);
  return toDateInputValue(date);
}

function getFirstDayOfYear() {
  const date = new Date();
  date.setMonth(0, 1);
  return toDateInputValue(date);
}

export function ReportsPage() {
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const canViewReports = hasPermission(user, "reports.view");
  const canManageReports = hasPermission(user, "reports.manage");
  const queryClient = useQueryClient();

  const [logoSrc, setLogoSrc] = useState<string | null>(null);
  const [operationalSchedule, setOperationalSchedule] = useState<OperationalReportConfig | null>(null);
  const [scheduleMessage, setScheduleMessage] = useState("");

  const businessBrandingQuery = useQuery({
    queryKey: ["business", "branding", activeBranchId],
    queryFn: () => getBusinessBranding({ accessToken }, activeBranchId),
    enabled: Boolean(accessToken && activeBranchId && canViewReports),
    staleTime: 5 * 60_000,
  });
  const branding = businessBrandingQuery.data;

  const operationalScheduleQuery = useQuery({
    queryKey: ["reports", "operational-schedule", user?.businessId],
    queryFn: () => getOperationalReportConfig({ accessToken }),
    enabled: Boolean(accessToken && user?.businessId && canViewReports),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (operationalScheduleQuery.data) setOperationalSchedule(operationalScheduleQuery.data);
  }, [operationalScheduleQuery.data]);

  const saveOperationalScheduleMutation = useMutation({
    mutationFn: () => {
      if (!operationalSchedule) throw new Error("Operational report settings are not loaded.");
      const { id: _id, businessId: _businessId, createdAt: _createdAt, updatedAt: _updatedAt, ...config } = operationalSchedule;
      return updateOperationalReportConfig(config, { accessToken });
    },
    onSuccess: (config) => {
      setOperationalSchedule(config);
      setScheduleMessage("Operational report schedule saved.");
      queryClient.setQueryData(["reports", "operational-schedule", user?.businessId], config);
    },
    onError: (error: Error) => setScheduleMessage(error.message || "Unable to save the operational report schedule."),
  });

  function updateOperationalSchedule<K extends keyof OperationalReportConfig>(
    key: K,
    value: OperationalReportConfig[K],
  ) {
    setOperationalSchedule((current) => current ? { ...current, [key]: value } : current);
    setScheduleMessage("");
  }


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
  const [from, setFrom] = useState(getFirstDayOfMonth);
  const [to, setTo] = useState(getToday);
  const [selectedPeriod, setSelectedPeriod] = useState<"daily" | "monthly" | "annual" | "custom" | "all">("monthly");
  const [appliedRange, setAppliedRange] = useState<{
    from?: string;
    to?: string;
  }>({
    from: getFirstDayOfMonth(),
    to: getToday(),
  });

  const reportQuery = useQuery({
    queryKey: ["reports", "dashboard", activeBranchId, appliedRange],
    queryFn: () =>
      getDashboardReport(
        {
          from: appliedRange.from,
          to: appliedRange.to,
        },
        { accessToken },
        activeBranchId,
      ),
    enabled: Boolean(accessToken && activeBranchId && canViewReports),
    staleTime: 30_000,
  });

  function selectPeriod(period: "daily" | "monthly" | "annual" | "custom") {
    setSelectedPeriod(period);
    if (period === "custom") return;
    const end = getToday();
    const start = period === "daily" ? end : period === "annual" ? getFirstDayOfYear() : getFirstDayOfMonth();
    setFrom(start);
    setTo(end);
    setAppliedRange({ from: start, to: end });
  }

  function applyDateRange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (from > to) {
      return;
    }

    setSelectedPeriod("custom");
    setAppliedRange({ from, to });
  }

  function clearDateRange() {
    setFrom("");
    setTo("");
    setSelectedPeriod("all");
    setAppliedRange({});
  }

  const report = reportQuery.data;

  return (
    <main>
      <header
        className="reports-brand-header"
        style={{
          backgroundColor: safeBrandColor(branding?.receiptBackgroundColor, "#ffffff"),
          color: safeBrandColor(branding?.receiptTextColor, "#111827"),
          borderTop: `5px solid ${safeBrandColor(branding?.receiptPrimaryColor, "#1f7a4d")}`,
          borderBottom: `2px solid ${safeBrandColor(branding?.receiptAccentColor, "#f59e0b")}`,
        }}
      >
        {logoSrc ? <img src={logoSrc} alt={`${branding?.name ?? "Business"} logo`} className="reports-brand-logo" /> : null}
        <div>
          <p className="reports-brand-name">{branding?.name ?? "Business reports"}</p>
          <h1>Reports</h1>
          <p>{[branding?.address, branding?.phone, branding?.email, branding?.website].filter(Boolean).join(" · ")}</p>
        </div>
        <button type="button" onClick={() => window.print()}>Print report</button>
      </header>
      <p>
        Business performance and operational summary for the selected branch.
      </p>

      {canManageReports && (
        <section className="reports-period-section" aria-labelledby="operational-schedule-heading">
          <h2 id="operational-schedule-heading">Operational report delivery schedule</h2>
          <p>Scheduled reports are emailed to the enabled shared recipients configured under Finance. Times use the business timezone.</p>
          {operationalScheduleQuery.isLoading && <p>Loading schedule settings…</p>}
          {operationalScheduleQuery.isError && <p role="alert">Unable to load operational report schedule.</p>}
          {operationalSchedule && (
            <form onSubmit={(event) => { event.preventDefault(); saveOperationalScheduleMutation.mutate(); }}>
              <label>
                <input type="checkbox" checked={operationalSchedule.enabled}
                  onChange={(event) => updateOperationalSchedule("enabled", event.target.checked)} />
                Enable operational report scheduling
              </label>
              <fieldset>
                <legend>Daily report</legend>
                <label><input type="checkbox" checked={operationalSchedule.dailyEnabled}
                  onChange={(event) => updateOperationalSchedule("dailyEnabled", event.target.checked)} /> Enable daily report</label>
                <label>Delivery hour <input type="number" min="0" max="23" value={operationalSchedule.dailyHour}
                  onChange={(event) => updateOperationalSchedule("dailyHour", Number(event.target.value))} /></label>
                <label>Delivery minute <input type="number" min="0" max="59" value={operationalSchedule.dailyMinute}
                  onChange={(event) => updateOperationalSchedule("dailyMinute", Number(event.target.value))} /></label>
              </fieldset>
              <fieldset>
                <legend>Monthly report</legend>
                <label><input type="checkbox" checked={operationalSchedule.monthlyEnabled}
                  onChange={(event) => updateOperationalSchedule("monthlyEnabled", event.target.checked)} /> Enable monthly report</label>
                <label>Day of month <input type="number" min="1" max="28" value={operationalSchedule.monthlyDayOfMonth}
                  onChange={(event) => updateOperationalSchedule("monthlyDayOfMonth", Number(event.target.value))} /></label>
                <label>Delivery hour <input type="number" min="0" max="23" value={operationalSchedule.monthlyHour}
                  onChange={(event) => updateOperationalSchedule("monthlyHour", Number(event.target.value))} /></label>
                <label>Delivery minute <input type="number" min="0" max="59" value={operationalSchedule.monthlyMinute}
                  onChange={(event) => updateOperationalSchedule("monthlyMinute", Number(event.target.value))} /></label>
              </fieldset>
              <fieldset>
                <legend>Annual report</legend>
                <label><input type="checkbox" checked={operationalSchedule.annualEnabled}
                  onChange={(event) => updateOperationalSchedule("annualEnabled", event.target.checked)} /> Enable annual report</label>
                <label>Month <input type="number" min="1" max="12" value={operationalSchedule.annualMonth}
                  onChange={(event) => updateOperationalSchedule("annualMonth", Number(event.target.value))} /></label>
                <label>Day of month <input type="number" min="1" max="28" value={operationalSchedule.annualDayOfMonth}
                  onChange={(event) => updateOperationalSchedule("annualDayOfMonth", Number(event.target.value))} /></label>
                <label>Delivery hour <input type="number" min="0" max="23" value={operationalSchedule.annualHour}
                  onChange={(event) => updateOperationalSchedule("annualHour", Number(event.target.value))} /></label>
                <label>Delivery minute <input type="number" min="0" max="59" value={operationalSchedule.annualMinute}
                  onChange={(event) => updateOperationalSchedule("annualMinute", Number(event.target.value))} /></label>
              </fieldset>
              <p>Email delivery uses the shared Finance recipient list. WhatsApp delivery remains unavailable until an approved staff-report template is configured.</p>
              <button type="submit" disabled={saveOperationalScheduleMutation.isPending || operationalScheduleQuery.isLoading}>
                {saveOperationalScheduleMutation.isPending ? "Saving…" : "Save operational schedule"}
              </button>
              {scheduleMessage && <p role="status">{scheduleMessage}</p>}
            </form>
          )}
        </section>
      )}

      <section aria-labelledby="reports-period-heading">
        <h2 id="reports-period-heading">Report period</h2>

        <div role="group" aria-label="Operational report period presets">
          {(["daily", "monthly", "annual", "custom"] as const).map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={selectedPeriod === period}
              onClick={() => selectPeriod(period)}
            >
              {period.charAt(0).toUpperCase() + period.slice(1)}
            </button>
          ))}
        </div>

        <form onSubmit={applyDateRange}>
          <label>
            From
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>

          <label>
            To
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>

          <button type="submit" disabled={from > to}>
            Apply
          </button>

          <button type="button" onClick={clearDateRange}>
            All time
          </button>
        </form>

        {from > to && (
          <p role="alert">The From date must be before or equal to the To date.</p>
        )}
      </section>

      {reportQuery.isLoading && <p>Loading reports...</p>}

      {reportQuery.isError && (
        <section role="alert">
          <h2>Unable to load reports</h2>
          <p>
            {reportQuery.error instanceof ApiError
              ? reportQuery.error.message
              : "Something went wrong while loading the report."}
          </p>
          <button type="button" onClick={() => reportQuery.refetch()}>
            Try again
          </button>
        </section>
      )}

      {report && (
        <>
          <p>
            Showing {formatDate(report.period.from)} to{" "}
            {formatDate(report.period.to)}
          </p>

          <section aria-labelledby="orders-report-heading">
            <h2 id="orders-report-heading">Orders</h2>
            <p>Total orders: {report.orders.total.toLocaleString()}</p>
          </section>

          <section aria-labelledby="invoices-report-heading">
            <h2 id="invoices-report-heading">Invoices</h2>
            <p>Total invoices: {report.invoices.total.toLocaleString()}</p>
            <p>
              Total Invoice Value: {formatMoney(report.invoices.totalAmount)}
            </p>
            <p><small>Value of all invoices issued</small></p>
            <p>
              Unpaid Invoice Balance:{" "}
              {formatMoney(report.invoices.outstandingAmount)}
            </p>
            <p><small>Amount customers still owe</small></p>
          </section>

          <section aria-labelledby="collection-report-heading">
            <h2 id="collection-report-heading">Collection Statement</h2>
            <p>Applied to invoices: {formatMoney(report.invoices.collectedAmount)}</p>
            <p><small>Customer payments less refunds applied to invoices</small></p>
            <p>Unpaid Invoice Balance: {formatMoney(report.invoices.outstandingAmount)}</p>
            <p>Collection rate: {report.invoices.collectionRate.toFixed(1)}%</p>
            <p>Picked up garments: {report.pickup.pickedUpCount.toLocaleString()}</p>
            <p>Unpicked garments: {report.pickup.unpickedCount.toLocaleString()}</p>

            <h3>Unpaid Invoice Balance by Year → Month</h3>
            {Object.entries(report.invoices.outstandingByYearMonth).map(([year, months]) => (
              <div key={year}>
                <h4>{year}</h4>
                {Object.entries(months).map(([month, bucket]) => (
                  <div key={month}>
                    <strong>{month}</strong>: {bucket.invoiceCount} invoices — {formatMoney(bucket.outstandingAmount)}
                  </div>
                ))}
              </div>
            ))}

            <h3>Management Advice / Attention Areas</h3>
            <ul>
              {report.managementInsights.map((insight) => <li key={insight}>{insight}</li>)}
            </ul>
          </section>

          <section aria-labelledby="payments-report-heading">
            <h2 id="payments-report-heading">Payments</h2>
            <p>Payments Received: {formatMoney(report.payments.received)}</p>
            <p><small>Actual payments collected against invoices</small></p>
            <p>Refunds Issued: {formatMoney(report.payments.refunded)}</p>
            <p>Net Payments Retained: {formatMoney(report.payments.netReceived)}</p>
            <h3>Payments by method</h3>
            <ul>
              <li>Cash: {formatMoney(report.payments.byMethod.CASH)}</li>
              <li>POS: {formatMoney(report.payments.byMethod.POS)}</li>
              <li>Bank transfer: {formatMoney(report.payments.byMethod.TRANSFER)}</li>
              <li>Customer account: {formatMoney(report.payments.byMethod.PAY_FROM_ACCOUNT)}</li>
            </ul>
          </section>

          <section aria-labelledby="expenses-report-heading">
            <h2 id="expenses-report-heading">Recognized expenses</h2>
            <p>Total approved expenses: {formatMoney(report.expenses.total)}</p>
            {report.expenses.items.length === 0 ? (
              <p>No approved expenses were recognized in this period.</p>
            ) : (
              <table>
                <thead><tr><th>Expense</th><th>Category</th><th>Incurred</th><th>Amount</th><th>Reference</th><th>Notes</th></tr></thead>
                <tbody>
                  {report.expenses.items.map((expense) => (
                    <tr key={expense.id}>
                      <td>{expense.description}</td>
                      <td>{expense.category}</td>
                      <td>{formatDate(expense.incurredAt)}</td>
                      <td>{formatMoney(expense.amount)}</td>
                      <td>{expense.reference || "—"}</td>
                      <td>{expense.note || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section aria-labelledby="customers-report-heading">
            <h2 id="customers-report-heading">Customers</h2>
            <p>
              Active customers: {report.customers.active.toLocaleString()}
            </p>
          </section>

          <section aria-labelledby="inventory-report-heading">
            <h2 id="inventory-report-heading">Inventory</h2>
            <p>
              Stock items: {report.inventory.stockItems.toLocaleString()}
            </p>
            <p>
              Movements: {report.inventory.movements.toLocaleString()}
            </p>
          </section>
        </>
      )}
    </main>
  );
}
