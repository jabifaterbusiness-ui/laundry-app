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
  const grossInvoiced = report.detail.invoices.reduce(
    (sum, invoice) => sum + (Number.isFinite(invoice.amount) ? invoice.amount : 0),
    0,
  );
  const customerAccountCredits = report.detail.payments
    .filter((payment) => payment.source === "CUSTOMER_ACCOUNT_CREDIT")
    .reduce((sum, payment) => sum + payment.amount, 0);
  const expenseRows: Array<[string, string]> = Object.entries(report.expenses.byCategory)
    .map(([category, amount]) => [category, money(amount, input.currencyCode)] as [string, string]);
  const paidExpenseRows: Array<[string, string]> = report.detail.recognizedExpenses
    .map((expense) => [
      `Paid · ${expense.category} · ${expense.description || "Expense"}`,
      money(expense.amount, input.currencyCode),
    ] as [string, string]);
  const unpaidExpenseRows: Array<[string, string]> = report.detail.unpaidRecognizedExpenses
    .map((expense) => [
      `Not paid · ${expense.category} · ${expense.description || "Expense"}`,
      money(expense.amount, input.currencyCode),
    ] as [string, string]);
  const unpaidRecognizedTotal = report.detail.unpaidRecognizedExpenses.reduce(
    (sum, expense) => sum + expense.amount,
    0,
  );
  const payrollRows: Array<[string, string]> = report.detail.finalizedPayroll
    .map((payroll) => [
      `Payroll · Salary — ${payroll.employeeId}`,
      money(payroll.grossPay, input.currencyCode),
    ] as [string, string]);

  const refundRows: Array<[string, string]> = report.detail.refunds.map((refund) => {
    const invoice = report.detail.invoices.find((item) => item.id === refund.invoiceId);
    const date = refund.createdAt.toLocaleDateString("en-NG");
    return [`Refund · ${invoice?.invoiceNumber ?? "Invoice"} · ${date}`, money(refund.amount, input.currencyCode)];
  });

  const profitLabel = report.profitOrLoss.amount >= 0 ? "PROFIT" : "LOSS";
  const rows: Array<[string, string]> = [
    ["Gross invoiced", money(grossInvoiced, input.currencyCode)],
    ["Payments received", money(report.revenue.grossPaymentsReceived, input.currencyCode)],
    ["Direct invoice payments (excluding customer account credits)", money(Math.max(report.revenue.grossPaymentsReceived - customerAccountCredits, 0), input.currencyCode)],
    ["Customer account credits (included above)", money(customerAccountCredits, input.currencyCode)],
    ["Refunds paid", money(report.revenue.refunds, input.currencyCode)],
    ["Refund details", ""],
    ...(refundRows.length ? refundRows : [["No refunds in this period", ""] as [string, string]]),
    ["Net revenue", money(report.revenue.netRevenue, input.currencyCode)],
    ["Expenses by category", ""],
    ...expenseRows,
    ["Paid expense details", ""],
    ...(paidExpenseRows.length ? paidExpenseRows : [["No paid expenses in this period", ""] as [string, string]]),
    ["Payroll disbursements", ""],
    ...(payrollRows.length ? payrollRows : [["No payroll disbursements in this period", ""] as [string, string]]),
    ["Total expenses", money(report.expenses.total, input.currencyCode)],
    ...(unpaidExpenseRows.length
      ? [
          ["Recognized but unpaid — excluded from cash-basis total", ""] as [string, string],
          ...unpaidExpenseRows,
          ["Recognized but unpaid total", money(unpaidRecognizedTotal, input.currencyCode)] as [string, string],
        ]
      : []),
    [profitLabel, money(Math.abs(report.profitOrLoss.amount), input.currencyCode)],
    ["TOTAL OUTSTANDING INVOICES", money(report.totalOutstandingInvoices, input.currencyCode)],
  ];
  const strongLabels = new Set([
    "Net revenue",
    "Refund details",
    "Expenses by category",
    "Paid expense details",
    "Total expenses",
    "Recognized but unpaid — excluded from cash-basis total",
    "Recognized but unpaid total",
    "PROFIT",
    "LOSS",
    "TOTAL OUTSTANDING INVOICES",
  ]);
  const outstandingIndex = rows.length - 1;
  const rowMarkup = rows.map(([label, value], index) => {
    const y = 420 + index * 65;
    const strong = strongLabels.has(label) || index === outstandingIndex;
    const displayLabel = label.length > 68 ? `${label.slice(0, 65)}…` : label;
    return '<text x="70" y="' + y + '" font-family="Arial" font-size="' + (strong ? 32 : 28) + '" font-weight="' + (strong ? "bold" : "normal") + '" fill="#52606d">' + escapeXml(displayLabel) + '</text>' +
      '<text x="1125" y="' + y + '" text-anchor="end" font-family="Arial" font-size="' + (strong ? 34 : 29) + '" font-weight="bold" fill="#17202a">' + escapeXml(value) + '</text>' +
      '<line x1="70" y1="' + (y + 35) + '" x2="1130" y2="' + (y + 35) + '" stroke="' + accentColor + '" stroke-width="2"/>';
  }).join("");
  const imageHeight = Math.max(1600, 420 + rows.length * 65 + 100);
  const svg = '<svg width="1200" height="' + imageHeight + '" xmlns="http://www.w3.org/2000/svg">' +
    '<rect width="1200" height="' + imageHeight + '" fill="#ffffff"/>' +
    '<rect width="1200" height="190" fill="' + primaryColor + '"/>' + logoMarkup +
    '<text x="60" y="78" font-family="Arial" font-size="42" font-weight="bold" fill="#ffffff">' + escapeXml(input.businessName) + '</text>' +
    '<text x="60" y="138" font-family="Arial" font-size="28" fill="#d9e2ec">' + escapeXml(periodTitle) + ' Financial Statement</text>' +
    '<text x="60" y="245" font-family="Arial" font-size="23" fill="#52606d">' + escapeXml(contact) + '</text>' +
    '<text x="60" y="315" font-family="Arial" font-size="30" font-weight="bold" fill="' + primaryColor + '">' + escapeXml(input.periodLabel) + '</text>' +
    rowMarkup +
    '<text x="60" y="' + (imageHeight - 40) + '" font-family="Arial" font-size="20" fill="#7b8794">Generated from posted cash receipts, refunds and paid expenses.</text>' +
    '</svg>';
  return sharp(Buffer.from(svg)).png().toBuffer();
}
