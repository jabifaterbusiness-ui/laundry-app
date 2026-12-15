import type { getDashboardReport } from "../reports.service.js";

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

function money(value: number, currencyCode: string) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: currencyCode, maximumFractionDigits: 0 }).format(value);
}

export function renderOperationalReportEmail(input: {
  businessName: string;
  branchName: string;
  currencyCode: string;
  periodLabel: string;
  businessLogoUrl?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  primaryColor?: string | null;
  accentColor?: string | null;
  backgroundColor?: string | null;
  textColor?: string | null;
  report: Awaited<ReturnType<typeof getDashboardReport>>;
}) {
  const color = (value: string | null | undefined, fallback: string) =>
    value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  const primary = color(input.primaryColor, "#17324d");
  const accent = color(input.accentColor, "#16a085");
  const background = color(input.backgroundColor, "#f2f5f9");
  const text = color(input.textColor, "#17202a");
  const contacts = [input.address, input.phone, input.email, input.website].filter((value): value is string => Boolean(value?.trim()));
  const logo = input.businessLogoUrl && /^https:\/\//i.test(input.businessLogoUrl)
    ? '<img src="' + escapeHtml(input.businessLogoUrl) + '" alt="' + escapeHtml(input.businessName) + ' logo" style="max-width:120px;max-height:72px;object-fit:contain;margin-bottom:12px">'
    : "";
  const paymentRows = Object.entries(input.report.payments.byMethod).map(([method, amount]) =>
    "<tr><td>" + escapeHtml(method.replaceAll("_", " ")) + "</td><td style=\"text-align:right\">" +
    money(amount, input.currencyCode) + "</td></tr>",
  ).join("");
  const expenseRows = input.report.expenses.items.map((item) =>
    "<tr><td>" + escapeHtml(item.category.replaceAll("_", " ")) + "</td><td>" +
    escapeHtml(item.description) + "</td><td style=\"text-align:right\">" +
    money(item.amount, input.currencyCode) + "</td></tr>",
  ).join("");
  const insights = input.report.managementInsights.map((item) => "<li>" + escapeHtml(item) + "</li>").join("");

  return '<!doctype html><html><body style="margin:0;padding:24px;background:' + background +
    ';font-family:Arial,sans-serif;color:' + text + '"><main style="max-width:780px;margin:auto;background:#fff;border:1px solid #e4eaf0;border-radius:14px;overflow:hidden">' +
    '<header style="padding:24px;background:' + primary + ';color:#fff;text-align:center;border-bottom:5px solid ' + accent + '">' +
    logo + '<h1 style="margin:0 0 8px">' + escapeHtml(input.businessName) + '</h1><h2 style="margin:0;font-size:17px">' +
    escapeHtml(input.branchName) + ' — Operational Report</h2><p>' + escapeHtml(input.periodLabel) + '</p>' +
    '<p style="font-size:12px">' + contacts.map(escapeHtml).join(" | ") + '</p></header><section style="padding:24px">' +
    '<h2>Operational summary</h2><table style="width:100%;border-collapse:collapse"><tbody>' +
    '<tr><td>Drop-offs / received orders</td><td style="text-align:right">' + input.report.orders.total.toLocaleString() + '</td></tr>' +
    '<tr><td>Total received-order value (paid and unpaid)</td><td style="text-align:right">' + money(input.report.orders.orderValue, input.currencyCode) + '</td></tr>' +
    '<tr><td>Invoices issued</td><td style="text-align:right">' + input.report.invoices.total.toLocaleString() + '</td></tr>' +
    '<tr><td>Invoice value</td><td style="text-align:right">' + money(input.report.invoices.totalAmount, input.currencyCode) + '</td></tr>' +
    '<tr><td>Collected</td><td style="text-align:right">' + money(input.report.invoices.collectedAmount, input.currencyCode) + '</td></tr>' +
    '<tr><td>Outstanding</td><td style="text-align:right">' + money(input.report.invoices.outstandingAmount, input.currencyCode) + '</td></tr>' +
    '<tr><td>Refunds paid</td><td style="text-align:right">' + money(input.report.payments.refunded, input.currencyCode) + '</td></tr>' +
    '<tr><td>Net payments received</td><td style="text-align:right">' + money(input.report.payments.netReceived, input.currencyCode) + '</td></tr>' +
    '<tr><td>Approved expenses</td><td style="text-align:right">' + money(input.report.expenses.total, input.currencyCode) + '</td></tr>' +
    '<tr><td>Picked up garments</td><td style="text-align:right">' + input.report.pickup.pickedUpCount.toLocaleString() + '</td></tr>' +
    '<tr><td>Unpicked garments</td><td style="text-align:right">' + input.report.pickup.unpickedCount.toLocaleString() + '</td></tr>' +
    '</tbody></table><h2>Payments by method</h2><table style="width:100%;border-collapse:collapse">' + paymentRows +
    '</table><h2>Approved expense details</h2><table style="width:100%;border-collapse:collapse">' +
    '<thead><tr><th>Category</th><th>Description</th><th>Amount</th></tr></thead><tbody>' + expenseRows +
    '</tbody></table><h2>Management insights</h2><ul>' + insights +
    '</ul></section></main></body></html>';
}
