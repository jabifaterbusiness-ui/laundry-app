import type { getBusinessFinancialStatement } from "../business-financial-statement.service.js";

function money(amount: number, currencyCode: string) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: currencyCode,
    maximumFractionDigits: 0,
  }).format(amount);
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function renderFinancialStatementEmail(input: {
  businessName: string;
  businessLogoUrl?: string | null;
  businessLogoContentId?: string | null;
  businessAddress?: string | null;
  businessPhone?: string | null;
  businessEmail?: string | null;
  businessWebsite?: string | null;
  brandPrimaryColor?: string | null;
  brandAccentColor?: string | null;
  brandBackgroundColor?: string | null;
  brandTextColor?: string | null;
  periodTitle?: string;
  periodLabel: string;
  currencyCode: string;
  report: Awaited<ReturnType<typeof getBusinessFinancialStatement>>;
}) {
  const { report } = input;
  const periodTitle = input.periodTitle ?? "Monthly";
  const safeColor = (value: string | null | undefined, fallback: string) =>
    value && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
  const primary = safeColor(input.brandPrimaryColor, "#17324d");
  const accent = safeColor(input.brandAccentColor, "#16a085");
  const pageBackground = safeColor(input.brandBackgroundColor, "#f2f5f9");
  const textColor = safeColor(input.brandTextColor, "#17202a");
  const companyContacts = [
    input.businessAddress,
    input.businessPhone,
    input.businessEmail,
    input.businessWebsite,
  ].filter((value): value is string => Boolean(value?.trim()));
  const logoUrl = input.businessLogoUrl?.trim();
  const logo = input.businessLogoContentId
    ? `<img src="cid:${escapeHtml(input.businessLogoContentId)}" alt="${escapeHtml(input.businessName)} logo" style="display:block;max-width:132px;max-height:88px;object-fit:contain;margin:0 auto 14px">`
    : logoUrl && /^https:\/\//i.test(logoUrl)
      ? `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(input.businessName)} logo" style="display:block;max-width:132px;max-height:88px;object-fit:contain;margin:0 auto 14px">`
      : "";

    const categoryRows = Object.entries(report.expenses.byCategory)
      .map(
        ([category, amount]) => `
          <tr>
            <td style="padding:10px 12px;border-bottom:1px solid #e4eaf0;background:#f8fafc">${escapeHtml(category)}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e4eaf0;background:#f8fafc;text-align:right;font-weight:600">${money(amount, input.currencyCode)}</td>
          </tr>
        `,
      )
      .join("");

  const resultLabel =
    report.profitOrLoss.amount >= 0 ? "Profit" : "Loss";

  return `
<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:${pageBackground};font-family:Arial,sans-serif;color:${textColor}">
    <div style="max-width:780px;margin:0 auto;background:#fff;border:1px solid #e4eaf0;border-radius:14px;overflow:hidden">
      <div style="padding:26px 30px;background:${primary};color:#fff;text-align:center;border-bottom:5px solid ${accent}">
        ${logo}
        <h1 style="margin:0 0 8px;font-size:26px;line-height:1.25">${escapeHtml(input.businessName)}</h1>
        ${companyContacts.length ? `<p style="margin:0;color:#e8eef5;font-size:12px;line-height:1.7">${companyContacts.map(escapeHtml).join(" &nbsp;|&nbsp; ")}</p>` : ""}
      </div>
      <div style="padding:28px 30px">
      <p style="margin:0 0 24px;color:#667085;font-size:15px">
        ${escapeHtml(periodTitle)} Financial Statement — ${escapeHtml(input.periodLabel)}
      </p>

      <table style="width:100%;border-collapse:collapse;border:1px solid #e4eaf0">
        <tr>
          <td style="padding:10px 0">Gross revenue</td>
          <td style="padding:10px 0;text-align:right">${money(report.revenue.grossInvoiced, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0">Refunds</td>
          <td style="padding:10px 0;text-align:right">${money(report.revenue.refunds, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0;font-weight:bold">Net revenue</td>
          <td style="padding:10px 0;text-align:right;font-weight:bold">${money(report.revenue.netRevenue, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0">Explicit recognized expenses</td>
          <td style="padding:10px 0;text-align:right">${money(report.expenses.explicit, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0">Salary expense</td>
          <td style="padding:10px 0;text-align:right">${money(report.expenses.salary, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0;font-weight:bold">Total expenses</td>
          <td style="padding:10px 0;text-align:right;font-weight:bold">${money(report.expenses.total, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:14px 0;font-size:18px;font-weight:bold;border-top:2px solid #17202a">${resultLabel}</td>
          <td style="padding:14px 0;text-align:right;font-size:18px;font-weight:bold;border-top:2px solid #17202a">${money(Math.abs(report.profitOrLoss.amount), input.currencyCode)}</td>
        </tr>
      </table>

      ${
        categoryRows
          ? `
      <h2 style="margin-top:30px">Expense breakdown</h2>
      <table style="width:100%;border-collapse:collapse">
        ${categoryRows}
      </table>
      `
          : ""
      }

      <p style="margin-top:28px;padding-top:16px;border-top:1px solid #e4eaf0;color:#667085;font-size:12px">
        This statement is generated from recognized accounting records for the business-wide reporting period.
      </p>
      </div>
      <div style="padding:12px 30px;background:#f8fafc;color:#667085;text-align:center;font-size:11px;border-top:1px solid #e4eaf0">
        ${escapeHtml(input.businessName)} · Financial statement
      </div>
    </div>
  </body>
</html>
`;
}
