import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../lib/api-client.js";
import { getDashboardReport, type DashboardReport } from "../../lib/reports-api.js";
import { getBusinessBranding, type BusinessBranding } from "../../lib/businesses-api.js";
import { useBusinessLogo } from "../../lib/use-business-logo.js";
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

function getToday() {
  return new Date().toISOString().slice(0, 10);
}

function getFirstDayOfMonth() {
  const date = new Date();
  date.setDate(1);
  return date.toISOString().slice(0, 10);
}

function datePartsInTimezone(timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { year: value("year"), month: value("month"), day: value("day") };
}

function getToday(timeZone = "Africa/Lagos") {
  const { year, month, day } = datePartsInTimezone(timeZone);
  return `${year}-${month}-${day}`;
}

function getFirstDayOfMonth(timeZone = "Africa/Lagos") {
  const { year, month } = datePartsInTimezone(timeZone);
  return `${year}-${month}-01`;
}

function getFirstDayOfYear(timeZone = "Africa/Lagos") {
  return `${datePartsInTimezone(timeZone).year}-01-01`;
}

function csvCell(value: string | number | null | undefined) {
  const text = value == null ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadOperationalReport(report: DashboardReport, branding: BusinessBranding, timeZone: string) {
  const dateFormat = new Intl.DateTimeFormat("en-NG", { timeZone, dateStyle: "medium" });
  const rows: Array<[string, string | number | null]> = [
    ["Business", branding.name],
    ["Address", branding.address],
    ["Phone", branding.phone],
    ["Email", branding.email],
    ["Report type", "Operational report"],
    ["Period from", report.period.from ? dateFormat.format(new Date(report.period.from)) : "All available data"],
    ["Period to", report.period.to ? dateFormat.format(new Date(report.period.to)) : "All available data"],
    ["Orders", report.orders.total],
    ["Invoices", report.invoices.total],
    ["Invoice value", report.invoices.totalAmount],
    ["Collected against invoices", report.invoices.collectedAmount],
    ["Outstanding invoices", report.invoices.outstandingAmount],
    ["Collection completion percent", report.invoices.collectionRate.toFixed(1)],
    ["Payments received", report.payments.received],
    ["Refunds", report.payments.refunded],
    ["Net payments retained", report.payments.netReceived],
    ["Picked up garments", report.pickup.pickedUpCount],
    ["Unpicked garments", report.pickup.unpickedCount],
    ["Total garments created in period", report.pickup.totalGarments],
    ["Active customers", report.customers.active],
    ["Stock items", report.inventory.stockItems],
    ["Inventory movements", report.inventory.movements],
    ...report.managementInsights.map((insight, index) => [`Management insight ${index + 1}`, insight] as [string, string]),
  ];
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `laundryangel-operational-report-${getToday(timeZone)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function ReportsPage() {
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const canViewReports = hasPermission(user, "reports.view");

  const brandingQuery = useQuery({
    queryKey: ["business-branding", activeBranchId],
    queryFn: () => getBusinessBranding({ accessToken }, activeBranchId),
    enabled: Boolean(accessToken && activeBranchId && canViewReports),
  });
  const timeZone = brandingQuery.data?.timezone ?? "Africa/Lagos";
  const businessLogo = useBusinessLogo({
    accessToken,
    branchId: activeBranchId,
    hasLogo: Boolean(brandingQuery.data?.logoUrl),
  });

  const [periodPreset, setPeriodPreset] = useState<"DAILY" | "MONTHLY" | "ANNUAL" | "CUSTOM" | "ALL">("MONTHLY");
  const [from, setFrom] = useState(() => getFirstDayOfMonth());
  const [to, setTo] = useState(() => getToday());
  const [appliedRange, setAppliedRange] = useState<{ from?: string; to?: string }>({
    from: getFirstDayOfMonth(),
    to: getToday(),
  });
  const periodTouched = useRef(false);

  useEffect(() => {
    if (!brandingQuery.data?.timezone || periodTouched.current) return;
    const nextFrom = getFirstDayOfMonth(timeZone);
    const nextTo = getToday(timeZone);
    setFrom(nextFrom);
    setTo(nextTo);
    setAppliedRange({ from: nextFrom, to: nextTo });
  }, [brandingQuery.data?.timezone, timeZone]);

  function applyPreset(preset: "DAILY" | "MONTHLY" | "ANNUAL") {
    periodTouched.current = true;
    const nextTo = getToday(timeZone);
    const nextFrom = preset === "DAILY" ? nextTo : preset === "ANNUAL" ? getFirstDayOfYear(timeZone) : getFirstDayOfMonth(timeZone);
    setPeriodPreset(preset);
    setFrom(nextFrom);
    setTo(nextTo);
    setAppliedRange({ from: nextFrom, to: nextTo });
  }

  function applyDateRange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    periodTouched.current = true;
    if (from > to) return;
    setPeriodPreset("CUSTOM");
    setAppliedRange({ from, to });
  }

  function clearDateRange() {
    periodTouched.current = true;
    setPeriodPreset("ALL");
    setFrom("");
    setTo("");
    setAppliedRange({});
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

  return (
    <main className="page-container reports-page">
      <header>
        <h1>Operational Reports</h1>
      <p>
        Business activity, collections, pickups and inventory for the selected branch.
      </p>
      </header>

      {brandingQuery.data && (
        <section className="report-brand-header" aria-label="Business details">
          {businessLogo.logoUrl ? <img src={businessLogo.logoUrl} alt={`${brandingQuery.data.name} logo`} /> : null}
          <div>
            <h2>{brandingQuery.data.name}</h2>
            {brandingQuery.data.address ? <p>{brandingQuery.data.address}</p> : null}
            <p>{[brandingQuery.data.phone, brandingQuery.data.email].filter(Boolean).join(" · ")}</p>
          </div>
        </section>
      )}

      <section aria-labelledby="reports-period-heading">
        <div className="report-period-presets report-no-print" aria-label="Operational report period presets">
          <button type="button" aria-pressed={periodPreset === "DAILY"} onClick={() => applyPreset("DAILY")}>Daily</button>
          <button type="button" aria-pressed={periodPreset === "MONTHLY"} onClick={() => applyPreset("MONTHLY")}>Monthly</button>
          <button type="button" aria-pressed={periodPreset === "ANNUAL"} onClick={() => applyPreset("ANNUAL")}>Annual</button>
          <button type="button" aria-pressed={periodPreset === "CUSTOM"} onClick={() => { periodTouched.current = true; setPeriodPreset("CUSTOM"); }}>Custom range</button>
        </div>
        <h2 id="reports-period-heading">Report period</h2>

        <form onSubmit={applyDateRange}>
          <label>
            From
            <input
              type="date"
              value={from}
              onChange={(event) => { periodTouched.current = true; setPeriodPreset("CUSTOM"); setFrom(event.target.value); }}
            />
          </label>

          <label>
            To
            <input
              type="date"
              value={to}
              onChange={(event) => { periodTouched.current = true; setPeriodPreset("CUSTOM"); setTo(event.target.value); }}
            />
          </label>

          <button type="submit" disabled={from > to}>
            Apply
          </button>

          <button type="button" onClick={clearDateRange} aria-pressed={periodPreset === "ALL"}>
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
          <div className="report-document-actions report-no-print">
            <button type="button" onClick={() => window.print()}>Print / Save as PDF</button>
            {brandingQuery.data ? <button type="button" onClick={() => downloadOperationalReport(report, brandingQuery.data!, timeZone)}>Download CSV</button> : null}
          </div>
          <p>
            Showing {formatDate(report.period.from)} to {formatDate(report.period.to)} ({timeZone})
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
            <p>Collection completion: {report.invoices.collectionRate.toFixed(1)}%</p>
            <p>Pickup completion: {(report.pickup.totalGarments > 0 ? (report.pickup.pickedUpCount / report.pickup.totalGarments) * 100 : 0).toFixed(1)}%</p>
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
