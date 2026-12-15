import sharp from "sharp";
import type { getDashboardReport } from "../reports.service.js";

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function money(value: number, currencyCode: string) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: currencyCode, maximumFractionDigits: 0 }).format(value);
}

export async function renderOperationalReportImage(input: {
  businessName: string;
  branchName: string;
  periodLabel: string;
  currencyCode: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  logo?: Buffer | null;
  report: Awaited<ReturnType<typeof getDashboardReport>>;
}) {
  const report = input.report;
  const logo = input.logo
    ? await sharp(input.logo).resize(180, 100, { fit: "inside", withoutEnlargement: true }).png().toBuffer()
    : null;
  const logoMarkup = logo
    ? '<image x="970" y="28" width="170" height="100" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,' + logo.toString("base64") + '"/>'
    : "";
  const contact = [input.address, input.phone, input.email, input.website].filter(Boolean).join(" · ");
  const rows: Array<[string, string]> = [
    ["Drop-offs / received orders", report.orders.total.toLocaleString("en-NG")],
    ["Total received-order value (paid and unpaid)", money(report.orders.orderValue, input.currencyCode)],
    ["Completed orders", report.orders.completed.toLocaleString("en-NG")],
    ["Cancelled orders", report.orders.cancelled.toLocaleString("en-NG")],
    ["Order completion rate", report.orders.completionRate.toFixed(1) + "%"],
    ["Invoices issued", report.invoices.total.toLocaleString("en-NG")],
    ["Gross invoice value", money(report.invoices.totalAmount, input.currencyCode)],
    ["Collected against invoices", money(report.invoices.collectedAmount, input.currencyCode)],
    ["Outstanding invoice balance", money(report.invoices.outstandingAmount, input.currencyCode)],
    ["Payments received", money(report.payments.received, input.currencyCode)],
    ["Customer account funding included", money(report.payments.accountCredits, input.currencyCode)],
    ["Customer account applied to invoices", money(report.payments.accountApplied, input.currencyCode)],
    ["Refunds paid", money(report.payments.refunded, input.currencyCode)],
    ["Net payments retained", money(report.payments.netReceived, input.currencyCode)],
    ["Approved recognized expenses", money(report.expenses.total, input.currencyCode)],
    ["Garments picked up", report.pickup.pickedUpCount.toLocaleString("en-NG")],
    ["Garments not picked up", report.pickup.unpickedCount.toLocaleString("en-NG")],
    ["Active customers", report.customers.active.toLocaleString("en-NG")],
  ];
  const rowMarkup = rows.map(([label, value], index) => {
    const y = 340 + index * 66;
    return '<text x="70" y="' + y + '" font-family="Arial" font-size="27" fill="#52606d">' + escapeXml(label) + '</text>' +
      '<text x="1125" y="' + y + '" text-anchor="end" font-family="Arial" font-size="28" font-weight="bold" fill="#17202a">' + escapeXml(value) + '</text>' +
      '<line x1="70" y1="' + (y + 22) + '" x2="1130" y2="' + (y + 22) + '" stroke="#e5e7eb" stroke-width="1"/>';
  }).join("");
  const svg = '<svg width="1200" height="1450" xmlns="http://www.w3.org/2000/svg">' +
    '<rect width="1200" height="1450" fill="#ffffff"/>' +
    '<rect width="1200" height="245" fill="#17202a"/>' +
    logoMarkup +
    '<text x="65" y="85" font-family="Arial" font-size="42" font-weight="bold" fill="#ffffff">' + escapeXml(input.businessName) + '</text>' +
    '<text x="65" y="145" font-family="Arial" font-size="29" fill="#d9e2ec">Operational Report · ' + escapeXml(input.branchName) + '</text>' +
    '<text x="65" y="200" font-family="Arial" font-size="24" fill="#d9e2ec">' + escapeXml(input.periodLabel) + '</text>' +
    '<text x="65" y="285" font-family="Arial" font-size="20" fill="#64748b">' + escapeXml(contact) + '</text>' +
    rowMarkup +
    '<text x="65" y="1375" font-family="Arial" font-size="20" fill="#64748b">Generated from LaundryAngel operational records for the selected branch and period.</text>' +
    '</svg>';
  return sharp(Buffer.from(svg)).png().toBuffer();
}
