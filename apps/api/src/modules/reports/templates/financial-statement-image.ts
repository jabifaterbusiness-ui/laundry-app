import sharp from "sharp";
import type { getBusinessFinancialStatement } from "../business-financial-statement.service.js";

function money(amount: number, currencyCode: string) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: currencyCode, maximumFractionDigits: 0 }).format(amount);
}

function escapeXml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

export async function renderFinancialStatementImage(input: {
  businessName: string;
  periodTitle?: string;
  periodLabel: string;
  currencyCode: string;
  report: Awaited<ReturnType<typeof getBusinessFinancialStatement>>;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  logo?: Buffer | null;
  primaryColor?: string | null;
  accentColor?: string | null;
}) {
  const { report } = input;
  const periodTitle = input.periodTitle ?? "Monthly";
  const primaryColor = input.primaryColor && /^#[0-9A-Fa-f]{6}$/.test(input.primaryColor) ? input.primaryColor : "#17202a";
  const accentColor = input.accentColor && /^#[0-9A-Fa-f]{6}$/.test(input.accentColor) ? input.accentColor : "#2563eb";
  const logo = input.logo
    ? await sharp(input.logo).resize(180, 100, { fit: "inside", withoutEnlargement: true }).png().toBuffer()
    : null;
  const logoMarkup = logo
    ? '<image x="970" y="28" width="170" height="100" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,' + logo.toString("base64") + '"/>'
    : "";
  const contact = [input.address, input.phone, input.email, input.website].filter(Boolean).join(" · ");
  const rows: Array<[string, string]> = [
    ["Payments received", money(report.revenue.grossPaymentsReceived, input.currencyCode)],
    ["Refunds", money(report.revenue.refunds, input.currencyCode)],
    ["Net revenue", money(report.revenue.netRevenue, input.currencyCode)],
    ["Recognized expenses", money(report.expenses.explicit, input.currencyCode)],
    ["Salary expense", money(report.expenses.salary, input.currencyCode)],
    ["Total expenses", money(report.expenses.total, input.currencyCode)],
    [report.profitOrLoss.amount >= 0 ? "PROFIT" : "LOSS", money(Math.abs(report.profitOrLoss.amount), input.currencyCode)],
    ["Total orders", report.operationalSummary.totalOrders.toLocaleString("en-NG")],
    ["Completed orders", report.operationalSummary.completedOrders.toLocaleString("en-NG")],
    ["Cancelled orders", report.operationalSummary.cancelledOrders.toLocaleString("en-NG")],
    ["Order completion rate", report.operationalSummary.completionRate.toFixed(1) + "%"],
  ];
  const rowMarkup = rows.map(([label, value], index) => {
    const y = 420 + index * 65;
    const strong = index === 2 || index === 5 || index === 6;
    return '<text x="70" y="' + y + '" font-family="Arial" font-size="' + (strong ? 32 : 28) + '" font-weight="' + (strong ? "bold" : "normal") + '" fill="#52606d">' + escapeXml(label) + '</text>' +
      '<text x="1125" y="' + y + '" text-anchor="end" font-family="Arial" font-size="' + (strong ? 34 : 29) + '" font-weight="bold" fill="#17202a">' + escapeXml(value) + '</text>' +
      '<line x1="70" y1="' + (y + 35) + '" x2="1130" y2="' + (y + 35) + '" stroke="' + accentColor + '" stroke-width="2"/>';
  }).join("");
  const categoryRows = Object.entries(report.expenses.byCategory).slice(0, 8).map(([category, amount], index) => {
    const y = 1260 + index * 38;
    return '<text x="80" y="' + y + '" font-family="Arial" font-size="22" fill="' + primaryColor + '">' + escapeXml(category) + '</text>' +
      '<text x="1120" y="' + y + '" text-anchor="end" font-family="Arial" font-size="22" font-weight="bold" fill="' + primaryColor + '">' + escapeXml(money(amount, input.currencyCode)) + '</text>';
  }).join("");
  const svg = '<svg width="1200" height="1600" xmlns="http://www.w3.org/2000/svg">' +
    '<rect width="1200" height="1600" fill="#ffffff"/>' +
    '<rect width="1200" height="190" fill="' + primaryColor + '"/>' + logoMarkup +
    '<text x="60" y="78" font-family="Arial" font-size="42" font-weight="bold" fill="#ffffff">' + escapeXml(input.businessName) + '</text>' +
    '<text x="60" y="138" font-family="Arial" font-size="28" fill="#d9e2ec">' + escapeXml(periodTitle) + ' Financial Statement</text>' +
    '<text x="60" y="245" font-family="Arial" font-size="23" fill="#52606d">' + escapeXml(contact) + '</text>' +
    '<text x="60" y="315" font-family="Arial" font-size="30" font-weight="bold" fill="' + primaryColor + '">' + escapeXml(input.periodLabel) + '</text>' +
    rowMarkup +
    '<text x="60" y="1190" font-family="Arial" font-size="28" font-weight="bold" fill="' + primaryColor + '">Expense categories</text>' +
    categoryRows +
    '<text x="60" y="1560" font-family="Arial" font-size="20" fill="#7b8794">Generated from recognized accounting records.</text>' +
    '</svg>';
  return sharp(Buffer.from(svg)).png().toBuffer();
}
