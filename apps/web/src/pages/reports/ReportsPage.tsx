import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import "./ReportsPage.css";
import { ApiError, apiFetchBlob } from "../../lib/api-client.js";
import { getBusinessBranding } from "../../lib/businesses-api.js";
import { getAnnualReport, getDashboardReport } from "../../lib/reports-api.js";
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

  const [annualYear, setAnnualYear] = useState(String(new Date().getFullYear()));
  const [logoSrc, setLogoSrc] = useState<string | null>(null);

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

  const annualReportQuery = useQuery({
    queryKey: ["reports", "annual", activeBranchId, annualYear],
    queryFn: () => getAnnualReport(Number(annualYear), { accessToken }, activeBranchId),
    enabled: Boolean(
      accessToken &&
        activeBranchId &&
        canViewReports &&
        /^\d{4}$/.test(annualYear),
    ),
    staleTime: 60_000,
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

      <section aria-labelledby="annual-report-heading">
        <h2 id="annual-report-heading">Annual Financial Report</h2>

        <label>
          Year
          <input
            type="number"
            min="2000"
            max="2100"
            value={annualYear}
            onChange={(event) => setAnnualYear(event.target.value)}
          />
        </label>

        {!activeBranchId && <p role="status">Select a branch to view its annual report.</p>}
        {annualReportQuery.isLoading && <p>Loading annual report...</p>}

        {annualReportQuery.isError && (
          <p role="alert">
            {annualReportQuery.error instanceof ApiError
              ? annualReportQuery.error.message
              : "Unable to load the annual report."}
          </p>
        )}

        {annualReportQuery.data && (
          <>
            <p>
              {annualReportQuery.data.period.year} financial report for the selected branch.
            </p>

            <h3>Annual financial summary</h3>
            <p>
              Gross revenue:{" "}
              {formatMoney(annualReportQuery.data.revenue.grossInvoiced)}
            </p>
            <p>
              Refunds issued: {formatMoney(annualReportQuery.data.revenue.refunds)}
            </p>
            <p>
              Net revenue:{" "}
              {formatMoney(annualReportQuery.data.revenue.netRevenue)}
            </p>
            <p>
              Total expenses:{" "}
              {formatMoney(annualReportQuery.data.expenses.total)}
            </p>
            <p>
              Profit/Loss:{" "}
              {formatMoney(annualReportQuery.data.profitOrLoss.amount)}
            </p>

            <h3>Annual collection</h3>
            <p>
              Invoices:{" "}
              {annualReportQuery.data.collection.annualInvoiceCount.toLocaleString()}
            </p>
            <p>
              Total Invoice Value:{" "}
              {formatMoney(
                annualReportQuery.data.collection.annualInvoiceAmount,
              )}
            </p>
            <p><small>Value of all invoices issued</small></p>
            <p>
              Applied to invoices:{" "}
              {formatMoney(
                annualReportQuery.data.collection.annualCollectedAmount,
              )}
            </p>
            <p><small>Customer payments less refunds applied to invoices</small></p>
            <p>
              Collection rate:{" "}
              {annualReportQuery.data.collection.collectionRate.toFixed(1)}%
            </p>
            <p>
              Year-end Unpaid Invoice Balance:{" "}
              {formatMoney(
                annualReportQuery.data.collection.yearEndOutstandingAmount,
              )}
            </p>
            <p><small>Amount customers still owe</small></p>

            <h3>Monthly financial trend</h3>
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Revenue</th>
                  <th>Expenses</th>
                  <th>Profit/Loss</th>
                </tr>
              </thead>
              <tbody>
                {annualReportQuery.data.monthlyTrend.map((month) => (
                  <tr key={month.month}>
                    <td>{month.month}</td>
                    <td>{formatMoney(month.netRevenue)}</td>
                    <td>{formatMoney(month.totalExpenses)}</td>
                    <td>{formatMoney(month.profitOrLoss)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h3>Unpaid invoices by Year → Month</h3>
            {Object.entries(
              annualReportQuery.data.outstandingByYearMonth,
            ).map(([year, months]) => (
              <div key={year}>
                <h4>{year}</h4>
                {Object.entries(months).map(([month, bucket]) => (
                  <div key={month}>
                    <strong>{month}</strong>: {bucket.invoiceCount} invoices —{" "}
                    {formatMoney(bucket.outstandingAmount)}
                    <ul>
                      {bucket.invoices.map((invoice) => (
                        <li key={invoice.invoiceId}>
                          {invoice.invoiceNumber}:{" "}
                          {formatMoney(invoice.outstanding)} unpaid
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ))}

          <h3>Management insights</h3>
            <ul>
              {annualReportQuery.data.managementInsights.map((insight) => (
                <li key={insight}>{insight}</li>
              ))}
            </ul>
          </>
        )}
      </section>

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
