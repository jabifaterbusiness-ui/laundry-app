import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../lib/api-client.js";
import { getAnnualReport, getDashboardReport, emailOperationalReport, emailAnnualOperationalReport, sendCustomOperationalReport, getOperationalReportConfig, updateOperationalReportConfig, type OperationalReportConfig, type DashboardReport, type AnnualReport } from "../../lib/reports-api.js";
import { getBusinessBranding } from "../../lib/businesses-api.js";
import { downloadExcelXml } from "../../lib/table-export.js";
import { hasPermission } from "../../lib/permissions.js";
import { useAuthStore } from "../../state/auth-store.js";

function formatMoney(value: number) {
  return `₦${value.toLocaleString()}`;
}

function formatDate(value: string | null) {
  if (!value) {
    return "All available data";
  }

  return new Date(value).toLocaleDateString();
}

function dateInputValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getToday() {
  return dateInputValue(new Date());
}

function getFirstDayOfMonth() {
  const date = new Date();
  date.setDate(1);
  return dateInputValue(date);
}

function getFirstDayOfYear() {
  const date = new Date();
  return dateInputValue(new Date(date.getFullYear(), 0, 1));
}

type ReportExportRow = { section: string; item: string; value: string | number };

function exportOperationalReport(report: DashboardReport, businessName: string, businessDetails: string[], logoUrl?: string) {
  const rows: ReportExportRow[] = [
    { section: "Business", item: "Name", value: businessName },
    ...businessDetails.map((detail, index) => ({ section: "Business", item: `Contact ${index + 1}`, value: detail })),
    { section: "Business", item: "Logo URL", value: logoUrl ?? "" },
    { section: "Period", item: "From", value: report.period.from ?? "All available data" },
    { section: "Period", item: "To", value: report.period.to ?? "All available data" },
    { section: "Drop-offs / Received Orders", item: "Total drop-offs / received orders", value: report.orders.total },
    { section: "Drop-offs / Received Orders", item: "Total received-order value", value: report.orders.orderValue },
    { section: "Drop-offs / Received Orders", item: "Completed orders", value: report.orders.completed },
    { section: "Drop-offs / Received Orders", item: "Cancelled orders", value: report.orders.cancelled },
    { section: "Drop-offs / Received Orders", item: "Order completion rate (%)", value: report.orders.completionRate },
    { section: "Invoices", item: "Invoice count", value: report.invoices.total },
    { section: "Invoices", item: "Total invoice value", value: report.invoices.totalAmount },
    { section: "Invoices", item: "Outstanding balance", value: report.invoices.outstandingAmount },
    { section: "Invoices", item: "Collected amount", value: report.invoices.collectedAmount },
    { section: "Invoices", item: "Collection rate (%)", value: report.invoices.collectionRate },
    { section: "Payments", item: "Received", value: report.payments.received },
    { section: "Payments", item: "Customer account funding", value: report.payments.accountCredits },
    { section: "Payments", item: "Customer account applied to invoices", value: report.payments.accountApplied },
    { section: "Payments", item: "Refunds paid", value: report.payments.refunded },
    { section: "Payments", item: "Net received", value: report.payments.netReceived },
    ...Object.entries(report.payments.byMethod).filter(([method]) => method !== "PAY_FROM_ACCOUNT").map(([method, amount]) => ({ section: "Payments by method", item: method, value: amount })),
    { section: "Expenses", item: "Recognized approved expenses", value: report.expenses.total },
    ...report.expenses.items.map((expense) => ({ section: "Expenses", item: expense.description + " (" + expense.category + ")", value: expense.amount })),
    { section: "Pickup", item: "Picked up garments", value: report.pickup.pickedUpCount },
    { section: "Pickup", item: "Unpicked garments", value: report.pickup.unpickedCount },
    { section: "Customers", item: "Active customers", value: report.customers.active },
    { section: "Inventory", item: "Stock items", value: report.inventory.stockItems },
    { section: "Inventory", item: "Movements", value: report.inventory.movements },
  ];
  for (const invoice of report.invoices.collectionStatement) {
    rows.push({ section: "Invoice collection", item: invoice.invoiceNumber, value: invoice.collected });
  }
  for (const insight of report.managementInsights) {
    rows.push({ section: "Management insight", item: insight, value: "" });
  }
  rows.push({ section: "Outstanding invoices", item: "TOTAL OUTSTANDING INVOICES", value: report.invoices.outstandingAmount });
  const from = report.period.from?.slice(0, 10) ?? "all";
  const to = report.period.to?.slice(0, 10) ?? "data";
  downloadExcelXml(
    `${businessName} Operational Report — ${from} to ${to}`,
    `Operational_Report_${from}_${to}`,
    [
      { header: "Section", value: (row) => row.section },
      { header: "Item", value: (row) => row.item },
      { header: "Value", value: (row) => row.value },
    ],
    rows,
  );
}

function exportAnnualOperationalReport(report: AnnualReport, businessName: string, businessDetails: string[], logoUrl?: string) {
  const rows: ReportExportRow[] = [
    { section: "Business", item: "Name", value: businessName },
    ...businessDetails.map((detail, index) => ({ section: "Business", item: `Contact ${index + 1}`, value: detail })),
    { section: "Business", item: "Logo URL", value: logoUrl ?? "" },
    { section: "Period", item: "Year", value: report.period.year },
    { section: "Revenue", item: "Payments received", value: report.revenue.grossPaymentsReceived },
    { section: "Revenue", item: "Refunds paid", value: report.revenue.refunds },
    { section: "Revenue", item: "Net revenue", value: report.revenue.netRevenue },
    ...Object.entries(report.expenses.byCategory).map(([category, amount]) => ({
      section: "Expenses",
      item: category.replaceAll("_", " "),
      value: amount,
    })),
    { section: "Expenses", item: "Total expenses", value: report.expenses.total },
    { section: "Profit / Loss", item: report.profitOrLoss.type, value: report.profitOrLoss.amount },
    { section: "Collection", item: "Invoice count", value: report.collection.annualInvoiceCount },
    { section: "Collection", item: "Invoice amount", value: report.collection.annualInvoiceAmount },
    { section: "Collection", item: "Collected amount", value: report.collection.annualCollectedAmount },
    { section: "Collection", item: "Collection rate (%)", value: report.collection.collectionRate },
  ];
  rows.push({ section: "Drop-offs / Received Orders", item: "Total drop-offs / received orders", value: report.operationalSummary.totalOrders });
  rows.push({ section: "Operational completion", item: "Completed orders", value: report.operationalSummary.completedOrders });
  rows.push({ section: "Operational completion", item: "Cancelled orders", value: report.operationalSummary.cancelledOrders });
  rows.push({ section: "Operational completion", item: "Order completion rate (%)", value: report.operationalSummary.completionRate });
  for (const month of report.monthlyTrend) {
    rows.push({ section: "Monthly trend", item: `${month.month} net revenue`, value: month.netRevenue });
    rows.push({ section: "Monthly trend", item: `${month.month} expenses`, value: month.totalExpenses });
    rows.push({ section: "Monthly trend", item: `${month.month} profit / loss`, value: month.profitOrLoss });
  }
  for (const insight of report.managementInsights) {
    rows.push({ section: "Management insight", item: insight, value: "" });
  }
  downloadExcelXml(
    `${businessName} Annual Operational Report — ${report.period.year}`,
    `Annual_Operational_Report_${report.period.year}`,
    [
      { header: "Section", value: (row) => row.section },
      { header: "Item", value: (row) => row.item },
      { header: "Value", value: (row) => row.value },
    ],
    rows,
  );
}

export function ReportsPage() {
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const canViewReports = hasPermission(user, "reports.view");
  const canManageReports = hasPermission(user, "reports.manage");
  const queryClient = useQueryClient();

  const [annualYear, setAnnualYear] = useState(String(new Date().getFullYear()));
  const [recipientEmail, setRecipientEmail] = useState("");
  const [emailMessage, setEmailMessage] = useState("");
  const [customDeliveryMessage, setCustomDeliveryMessage] = useState("");
  const [operationalSchedule, setOperationalSchedule] = useState<OperationalReportConfig | null>(null);
  const [scheduleMessage, setScheduleMessage] = useState("");
  const [from, setFrom] = useState(getFirstDayOfMonth);
  const [to, setTo] = useState(getToday);
  const [appliedRange, setAppliedRange] = useState<{
    from?: string;
    to?: string;
  }>({
    from: getFirstDayOfMonth(),
    to: getToday(),
  });

  const brandingQuery = useQuery({
    queryKey: ["reports", "business-branding", user?.businessId, activeBranchId],
    queryFn: () => getBusinessBranding({ accessToken }, activeBranchId),
    enabled: Boolean(accessToken && user?.businessId && activeBranchId && canViewReports),
  });

  const operationalScheduleQuery = useQuery({
    queryKey: ["reports", "operational-schedule", user?.businessId],
    queryFn: () => getOperationalReportConfig({ accessToken }),
    enabled: Boolean(accessToken && user?.businessId && canManageReports),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (operationalScheduleQuery.data) setOperationalSchedule(operationalScheduleQuery.data);
  }, [operationalScheduleQuery.data]);

  const annualReportQuery = useQuery({
    queryKey: ["reports", "annual", activeBranchId, annualYear],
    queryFn: () => getAnnualReport(Number(annualYear), { accessToken }, activeBranchId),
    enabled: Boolean(
      accessToken &&
        activeBranchId &&
        canViewReports &&
        /^\d{4}$/.test(annualYear),
    ),
  });

  const emailReportMutation = useMutation({
    mutationFn: () => emailOperationalReport({
      recipientEmail,
      ...(appliedRange.from && appliedRange.to ? { from: appliedRange.from, to: appliedRange.to } : {}),
    }, { accessToken }, activeBranchId),
    onSuccess: () => setEmailMessage("Operational report submitted to the email provider."),
    onError: (error) => setEmailMessage(error instanceof Error ? error.message : "Operational report email could not be submitted."),
  });

  const emailAnnualReportMutation = useMutation({
    mutationFn: () => emailAnnualOperationalReport({ recipientEmail, year: Number(annualYear) }, { accessToken }, activeBranchId),
    onSuccess: () => setEmailMessage("Annual operational report submitted to the email provider."),
    onError: (error) => setEmailMessage(error instanceof Error ? error.message : "Annual report email could not be submitted."),
  });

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

  const customOperationalDeliveryMutation = useMutation({
    mutationFn: (range: { from?: string; to?: string }) => sendCustomOperationalReport(range, { accessToken }, activeBranchId),
    onSuccess: (result) => setCustomDeliveryMessage(String(result.submitted) + (result.submitted === 1 ? " delivery submitted, " : " deliveries submitted, ") + String(result.failed) + " failed, " + String(result.skipped) + " already delivered or skipped. " + (result.period ? "Period: " + result.period + ". " : "") + result.message),
    onError: (error: Error) => setCustomDeliveryMessage(error.message || "The operational report could not be sent to shared recipients."),
  });

  function updateOperationalSchedule<K extends keyof OperationalReportConfig>(key: K, value: OperationalReportConfig[K]) {
    setOperationalSchedule((current) => current ? { ...current, [key]: value } : current);
    setScheduleMessage("");
  }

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
  });

  function applyDateRange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (from > to) {
      return;
    }

    setAppliedRange({ from, to });
  }

  function clearDateRange() {
    setFrom("");
    setTo("");
    setAppliedRange({});
  }

  const report = reportQuery.data;
  const branding = brandingQuery.data;
  const businessName = branding?.name ?? "LaundryAngel";
  const businessDetails = [branding?.address, branding?.phone, branding?.email, branding?.website].filter((value): value is string => Boolean(value));

  function applyPreset(preset: "daily" | "monthly" | "annual") {
    const today = getToday();
    const range = preset === "daily"
      ? { from: today, to: today }
      : preset === "monthly"
        ? { from: getFirstDayOfMonth(), to: today }
        : { from: getFirstDayOfYear(), to: today };
    setFrom(range.from);
    setTo(range.to);
    setAppliedRange(range);
  }

  return (
    <main>
      <h1>Reports</h1>
      <p>
        Business performance and operational summary for the selected branch.
      </p>
      <p role="note">Email, download and consent-gated WhatsApp delivery are available when a connected business WhatsApp number and approved staff-report template are configured under Communications.</p>
      {branding && (
        <div className="reports-business-branding">
          {branding.logoUrl && <img src={branding.logoUrl} alt={`${branding.name} logo`} />}
          <div>
            <strong>{branding.name}</strong>
            <span>{businessDetails.join(" · ")}</span>
          </div>
        </div>
      )}

      {canManageReports && (
        <section aria-labelledby="operational-schedule-heading">
          <h2 id="operational-schedule-heading">Operational report delivery schedule</h2>
          <p>Scheduled reports use the enabled shared recipients configured under Finance. Each period can use email, WhatsApp or both; WhatsApp requires recorded recipient consent. Times use the business timezone.</p>
          {operationalScheduleQuery.isLoading && <p>Loading schedule settings…</p>}
          {operationalScheduleQuery.isError && <p role="alert">Unable to load operational report schedule.</p>}
          {operationalSchedule && (
            <form onSubmit={(event) => { event.preventDefault(); saveOperationalScheduleMutation.mutate(); }}>
              <label><input type="checkbox" checked={operationalSchedule.enabled} onChange={(event) => updateOperationalSchedule("enabled", event.target.checked)} /> Enable operational report scheduling</label>
              <fieldset><legend>Daily report</legend>
                <label><input type="checkbox" checked={operationalSchedule.dailyEnabled} onChange={(event) => updateOperationalSchedule("dailyEnabled", event.target.checked)} /> Enable daily report</label>
                <label><input type="checkbox" checked={operationalSchedule.dailyEmailEnabled} onChange={(event) => updateOperationalSchedule("dailyEmailEnabled", event.target.checked)} /> Daily email</label>
                <label><input type="checkbox" checked={operationalSchedule.dailyWhatsappEnabled} onChange={(event) => updateOperationalSchedule("dailyWhatsappEnabled", event.target.checked)} /> Daily WhatsApp</label>
                <label>Delivery hour <input type="number" min="0" max="23" value={operationalSchedule.dailyHour} onChange={(event) => updateOperationalSchedule("dailyHour", Number(event.target.value))} /></label>
                <label>Delivery minute <input type="number" min="0" max="59" value={operationalSchedule.dailyMinute} onChange={(event) => updateOperationalSchedule("dailyMinute", Number(event.target.value))} /></label>
              </fieldset>
              <fieldset><legend>Monthly report</legend>
                <label><input type="checkbox" checked={operationalSchedule.monthlyEnabled} onChange={(event) => updateOperationalSchedule("monthlyEnabled", event.target.checked)} /> Enable monthly report</label>
                <label><input type="checkbox" checked={operationalSchedule.monthlyEmailEnabled} onChange={(event) => updateOperationalSchedule("monthlyEmailEnabled", event.target.checked)} /> Monthly email</label>
                <label><input type="checkbox" checked={operationalSchedule.monthlyWhatsappEnabled} onChange={(event) => updateOperationalSchedule("monthlyWhatsappEnabled", event.target.checked)} /> Monthly WhatsApp</label>
                <label>Day of month <input type="number" min="1" max="28" value={operationalSchedule.monthlyDayOfMonth} onChange={(event) => updateOperationalSchedule("monthlyDayOfMonth", Number(event.target.value))} /></label>
                <label>Delivery hour <input type="number" min="0" max="23" value={operationalSchedule.monthlyHour} onChange={(event) => updateOperationalSchedule("monthlyHour", Number(event.target.value))} /></label>
                <label>Delivery minute <input type="number" min="0" max="59" value={operationalSchedule.monthlyMinute} onChange={(event) => updateOperationalSchedule("monthlyMinute", Number(event.target.value))} /></label>
              </fieldset>
              <fieldset><legend>Annual report</legend>
                <label><input type="checkbox" checked={operationalSchedule.annualEnabled} onChange={(event) => updateOperationalSchedule("annualEnabled", event.target.checked)} /> Enable annual report</label>
                <label><input type="checkbox" checked={operationalSchedule.annualEmailEnabled} onChange={(event) => updateOperationalSchedule("annualEmailEnabled", event.target.checked)} /> Annual email</label>
                <label><input type="checkbox" checked={operationalSchedule.annualWhatsappEnabled} onChange={(event) => updateOperationalSchedule("annualWhatsappEnabled", event.target.checked)} /> Annual WhatsApp</label>
                <label>Month <input type="number" min="1" max="12" value={operationalSchedule.annualMonth} onChange={(event) => updateOperationalSchedule("annualMonth", Number(event.target.value))} /></label>
                <label>Day of month <input type="number" min="1" max="28" value={operationalSchedule.annualDayOfMonth} onChange={(event) => updateOperationalSchedule("annualDayOfMonth", Number(event.target.value))} /></label>
                <label>Delivery hour <input type="number" min="0" max="23" value={operationalSchedule.annualHour} onChange={(event) => updateOperationalSchedule("annualHour", Number(event.target.value))} /></label>
                <label>Delivery minute <input type="number" min="0" max="59" value={operationalSchedule.annualMinute} onChange={(event) => updateOperationalSchedule("annualMinute", Number(event.target.value))} /></label>
              </fieldset>
              <p>Email and WhatsApp use the shared Finance recipient list. Each WhatsApp recipient must have a phone number and recorded consent, and the approved staff-report template must be selected under Communications.</p>
              <button type="submit" disabled={saveOperationalScheduleMutation.isPending || operationalScheduleQuery.isLoading}>{saveOperationalScheduleMutation.isPending ? "Saving…" : "Save operational schedule"}</button>
              {scheduleMessage && <p role="status">{scheduleMessage}</p>}
            </form>
          )}
        </section>
      )}

      <section aria-labelledby="reports-period-heading">
        <h2 id="reports-period-heading">Report period</h2>
        <div className="reports-period-presets" aria-label="Report period presets">
          <button type="button" onClick={() => applyPreset("daily")}>Daily</button>
          <button type="button" onClick={() => applyPreset("monthly")}>Monthly</button>
          <button type="button" onClick={() => applyPreset("annual")}>Annual</button>
          <span>Or choose a custom date range.</span>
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
            <button
              type="button"
              onClick={() => exportAnnualOperationalReport(annualReportQuery.data!, businessName, businessDetails, branding?.logoUrl ?? undefined)}
            >
              Download annual report
            </button>
            {canManageReports && <button type="button" disabled={customOperationalDeliveryMutation.isPending || !activeBranchId} onClick={() => { setCustomDeliveryMessage(""); customOperationalDeliveryMutation.mutate({ from: annualYear + "-01-01", to: annualYear + "-12-31" }); }}>Send annual report to shared recipients</button>}
            {canManageReports && (
              <form onSubmit={(event) => { event.preventDefault(); setEmailMessage(""); emailAnnualReportMutation.mutate(); }}>
                <label>
                  Email annual report to
                  <input type="email" value={recipientEmail} onChange={(event) => setRecipientEmail(event.target.value)} required />
                </label>
                <button type="submit" disabled={emailAnnualReportMutation.isPending || !activeBranchId}>
                  {emailAnnualReportMutation.isPending ? "Sending…" : "Email annual report"}
                </button>
              </form>
            )}

            <h3>Annual financial summary</h3>
            <p>
              Payments received:{" "}
              {formatMoney(annualReportQuery.data.revenue.grossPaymentsReceived)}
            </p>
            <p>
              Refunds paid: {formatMoney(annualReportQuery.data.revenue.refunds)}
            </p>
            <p>
              Net revenue:{" "}
              {formatMoney(annualReportQuery.data.revenue.netRevenue)}
            </p>
            <div aria-label="Expenses">
              <h4>Expenses</h4>
              {Object.entries(annualReportQuery.data.expenses.byCategory).length === 0 ? (
                <p>No paid expenses in this period.</p>
              ) : (
                <ul>
                  {Object.entries(annualReportQuery.data.expenses.byCategory).map(([category, amount]) => (
                    <li key={category}>{category.replaceAll("_", " ")}: {formatMoney(amount)}</li>
                  ))}
                </ul>
              )}
              <p><strong>Total expenses: {formatMoney(annualReportQuery.data.expenses.total)}</strong></p>
            </div>
            <p>
              Profit/Loss:{" "}
              {formatMoney(annualReportQuery.data.profitOrLoss.amount)}
            </p>
            <p><strong>
              TOTAL OUTSTANDING INVOICES:{" "}
              {formatMoney(annualReportQuery.data.collection.yearEndOutstandingAmount)}
            </strong></p>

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

            <h3>Operational completion</h3>
            <p>Total drop-offs / received orders: {annualReportQuery.data.operationalSummary.totalOrders.toLocaleString()}</p>
            <p>Completed orders: {annualReportQuery.data.operationalSummary.completedOrders.toLocaleString()}</p>
            <p>Cancelled orders: {annualReportQuery.data.operationalSummary.cancelledOrders.toLocaleString()}</p>
            <p>Order completion rate: {annualReportQuery.data.operationalSummary.completionRate.toFixed(1)}%</p>

            <h3>Monthly financial trend</h3>
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Net revenue</th>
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
            {appliedRange.from && appliedRange.to
              ? `Showing ${formatDate(report.period.from)} to ${formatDate(report.period.to)}`
              : "Showing all available data"}
          </p>
          <button
            type="button"
            onClick={() => exportOperationalReport(report, businessName, businessDetails, branding?.logoUrl ?? undefined)}
          >
            Download operational report
          </button>
          {canManageReports && <button type="button" disabled={customOperationalDeliveryMutation.isPending || !activeBranchId} onClick={() => { setCustomDeliveryMessage(""); customOperationalDeliveryMutation.mutate(appliedRange); }}>Send selected-period report to shared recipients</button>}
          {customDeliveryMessage && <p role="status">{customDeliveryMessage}</p>}
          {canManageReports && (
            <form onSubmit={(event) => { event.preventDefault(); setEmailMessage(""); emailReportMutation.mutate(); }}>
              <label>
                Email operational report to
                <input type="email" value={recipientEmail} onChange={(event) => setRecipientEmail(event.target.value)} required />
              </label>
              <button type="submit" disabled={emailReportMutation.isPending || !activeBranchId}>
                {emailReportMutation.isPending ? "Sending…" : "Email operational report"}
              </button>
            </form>
          )}
          {emailMessage && <p role="status">{emailMessage}</p>}

          <section aria-labelledby="orders-report-heading">
            <h2 id="orders-report-heading">Drop-offs / Received Orders</h2>
            <p>Total drop-offs / received orders: {report.orders.total.toLocaleString()}</p>
          <p>Total received-order value: {formatMoney(report.orders.orderValue)}</p>
            <p>Completed orders: {report.orders.completed.toLocaleString()}</p>
            <p>Cancelled orders: {report.orders.cancelled.toLocaleString()}</p>
            <p>Order completion rate: {report.orders.completionRate.toFixed(1)}%</p>
            <p><small>Completed orders as a percentage of non-cancelled orders in the selected period</small></p>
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
            <p><small>Direct customer payments plus customer-account funding, counted once</small></p>
            <p>Refunds Paid: {formatMoney(report.payments.refunded)}</p>
            <p>Net Payments Retained: {formatMoney(report.payments.netReceived)}</p>
            <h3>Payments by method</h3>
            <ul>
              <li>Cash: {formatMoney(report.payments.byMethod.CASH)}</li>
              <li>POS: {formatMoney(report.payments.byMethod.POS)}</li>
              <li>Bank transfer: {formatMoney(report.payments.byMethod.TRANSFER)}</li>
              <li>Customer account funding: {formatMoney(report.payments.accountCredits)}</li>
              <li>Customer account applied to invoices: {formatMoney(report.payments.accountApplied)}</li>
            </ul>
          </section>

          <section aria-labelledby="expenses-report-heading">
            <h2 id="expenses-report-heading">Recognized expenses</h2>
            <p>Total approved expenses: {formatMoney(report.expenses.total)}</p>
            {report.expenses.items.length === 0 ? <p>No approved expenses were recognized in this period.</p> : (
              <table>
                <thead><tr><th>Expense</th><th>Category</th><th>Incurred</th><th>Amount</th><th>Reference</th><th>Notes</th></tr></thead>
                <tbody>{report.expenses.items.map((expense) => (
                  <tr key={expense.id}><td>{expense.description}</td><td>{expense.category}</td><td>{formatDate(expense.incurredAt)}</td><td>{formatMoney(expense.amount)}</td><td>{expense.reference || "—"}</td><td>{expense.note || "—"}</td></tr>
                ))}</tbody>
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
