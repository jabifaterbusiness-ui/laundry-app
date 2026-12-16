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
  periodTitle?: string;
  periodLabel: string;
  currencyCode: string;
  businessAddress?: string | null;
  businessPhone?: string | null;
  businessEmail?: string | null;
  businessWebsite?: string | null;
  logo?: Buffer | null;
  report: Awaited<ReturnType<typeof getBusinessFinancialStatement>>;
}) {
  const { report } = input;
  const periodTitle = input.periodTitle ?? "Monthly";

    const categoryRows = Object.entries(report.expenses.byCategory)
      .map(
        ([category, amount]) => `
          <tr>
            <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(category)}</td>
            <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${money(amount, input.currencyCode)}</td>
          </tr>
        `,
      )
      .join("");

  const grossInvoiced = report.detail.invoices.reduce(
    (sum, invoice) => sum + (Number.isFinite(invoice.amount) ? invoice.amount : 0),
    0,
  );
  const customerAccountCredits = report.detail.payments
    .filter((payment) => payment.source === "CUSTOMER_ACCOUNT_CREDIT")
    .reduce((sum, payment) => sum + payment.amount, 0);
  const paidExpenseRows = report.detail.recognizedExpenses.map((expense) => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(expense.description || expense.category)}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(expense.category)}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${expense.paidAt ? escapeHtml(expense.paidAt.toLocaleDateString("en-NG")) : "—"}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${money(expense.amount, input.currencyCode)}</td>
    </tr>
  `).join("");
  const unpaidExpenseRows = report.detail.unpaidRecognizedExpenses.map((expense) => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(expense.description || expense.category)}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(expense.category)}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${expense.recognizedAt ? escapeHtml(expense.recognizedAt.toLocaleDateString("en-NG")) : "—"}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${money(expense.amount, input.currencyCode)}</td>
    </tr>
  `).join("");
  const unpaidRecognizedTotal = report.detail.unpaidRecognizedExpenses.reduce(
    (sum, expense) => sum + expense.amount,
    0,
  );
  const payrollRows = report.detail.finalizedPayroll.map((payroll) => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #eee">Salary — ${escapeHtml(payroll.employeeId)}</td>
      <td style="padding:8px;border-bottom:1px solid #eee">Payroll</td>
      <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(payroll.periodStart.toLocaleDateString("en-NG"))}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${money(payroll.grossPay, input.currencyCode)}</td>
    </tr>
  `).join("");


  const refundRows = report.detail.refunds.map((refund) => {
    const invoice = report.detail.invoices.find((item) => item.id === refund.invoiceId);
    return `
      <tr>
        <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(refund.createdAt.toLocaleDateString("en-NG"))}</td>
        <td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(invoice?.invoiceNumber ?? "Invoice reference unavailable")}</td>
        <td style="padding:8px;border-bottom:1px solid #eee;text-align:right">${money(refund.amount, input.currencyCode)}</td>
      </tr>
    `;
  }).join("");

  const resultLabel =
    report.profitOrLoss.amount >= 0 ? "Profit" : "Loss";

  return `
<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f5f7fa;font-family:Arial,sans-serif;color:#17202a">
    <div style="max-width:720px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
      ${input.logo ? '<img src="cid:business-logo" alt="Business logo" style="max-width:180px;max-height:80px;object-fit:contain;margin-bottom:16px" />' : ""}
      <h1 style="margin:0 0 6px">${escapeHtml(input.businessName)}</h1>
      <p style="margin:0 0 16px;color:#667085;font-size:13px">${[input.businessAddress, input.businessPhone, input.businessEmail, input.businessWebsite].filter(Boolean).map((value) => escapeHtml(value!)).join(" · ")}</p>
      <p style="margin:0 0 24px;color:#667085">
        ${escapeHtml(periodTitle)} Financial Statement — ${escapeHtml(input.periodLabel)}
      </p>

      <table style="width:100%;border-collapse:collapse">
        <tr>
          <td style="padding:10px 0">Gross invoiced</td>
          <td style="padding:10px 0;text-align:right">${money(grossInvoiced, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0">Payments received</td>
          <td style="padding:10px 0;text-align:right">${money(report.revenue.grossPaymentsReceived, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0">Direct invoice payments (excluding customer account credits)</td>
          <td style="padding:10px 0;text-align:right">${money(Math.max(report.revenue.grossPaymentsReceived - customerAccountCredits, 0), input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0">Customer account credits (included in payments received)</td>
          <td style="padding:10px 0;text-align:right">${money(customerAccountCredits, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0">Refunds paid</td>
          <td style="padding:10px 0;text-align:right">${money(report.revenue.refunds, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:10px 0;font-weight:bold">Net revenue</td>
          <td style="padding:10px 0;text-align:right;font-weight:bold">${money(report.revenue.netRevenue, input.currencyCode)}</td>
        </tr>
        <tr>
          <td colspan="2" style="padding:10px 0;font-weight:bold;border-top:1px solid #eee">Expenses</td>
        </tr>
        ${categoryRows}
        <tr>
          <td style="padding:10px 0;font-weight:bold">Total expenses</td>
          <td style="padding:10px 0;text-align:right;font-weight:bold">${money(report.expenses.total, input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:14px 0;font-size:18px;font-weight:bold;border-top:2px solid #17202a">${resultLabel}</td>
          <td style="padding:14px 0;text-align:right;font-size:18px;font-weight:bold;border-top:2px solid #17202a">${money(Math.abs(report.profitOrLoss.amount), input.currencyCode)}</td>
        </tr>
        <tr>
          <td style="padding:14px 0;font-size:17px;font-weight:bold;border-top:2px solid #17202a">TOTAL OUTSTANDING INVOICES</td>
          <td style="padding:14px 0;text-align:right;font-size:17px;font-weight:bold;border-top:2px solid #17202a">${money(report.totalOutstandingInvoices, input.currencyCode)}</td>
        </tr>
      </table>

      <h2 style="margin:28px 0 10px">Refund details</h2>
      <table style="width:100%;border-collapse:collapse">
        <thead><tr><th align="left" style="padding:8px">Refund date</th><th align="left" style="padding:8px">Invoice</th><th align="right" style="padding:8px">Amount</th></tr></thead>
        <tbody>${refundRows || '<tr><td colspan="3" style="padding:8px">No refunds in this period.</td></tr>'}</tbody>
      </table>
      <h2 style="margin:28px 0 10px">Paid expense details</h2>
      <table style="width:100%;border-collapse:collapse">
        <thead><tr><th align="left" style="padding:8px">Description</th><th align="left" style="padding:8px">Category</th><th align="left" style="padding:8px">Recognized</th><th align="right" style="padding:8px">Amount</th></tr></thead>
        <tbody>${paidExpenseRows || '<tr><td colspan="4" style="padding:8px">No paid expenses in this period.</td></tr>'}</tbody>
      </table>
      <h2 style="margin:28px 0 10px">Payroll disbursement details</h2>
      <table style="width:100%;border-collapse:collapse">
        <thead><tr><th align="left" style="padding:8px">Employee / Description</th><th align="left" style="padding:8px">Type</th><th align="left" style="padding:8px">Period date</th><th align="right" style="padding:8px">Amount</th></tr></thead>
        <tbody>${payrollRows || '<tr><td colspan="4" style="padding:8px">No payroll disbursements in this period.</td></tr>'}</tbody>
      </table>
      ${unpaidExpenseRows ? `
        <h2 style="margin:28px 0 10px">Approved and recognized but not marked paid</h2>
        <p style="color:#667085;font-size:12px">These expenses are listed for completeness and are excluded from the cash-basis total until confirmed as paid.</p>
        <table style="width:100%;border-collapse:collapse">
          <thead><tr><th align="left" style="padding:8px">Description</th><th align="left" style="padding:8px">Category</th><th align="left" style="padding:8px">Recognized</th><th align="right" style="padding:8px">Amount</th></tr></thead>
          <tbody>${unpaidExpenseRows}
            <tr><td colspan="3" style="padding:8px;font-weight:bold">Recognized but unpaid total</td><td align="right" style="padding:8px;font-weight:bold">${money(unpaidRecognizedTotal, input.currencyCode)}</td></tr>
          </tbody>
        </table>
      ` : ""}

      <p style="margin-top:28px;color:#667085;font-size:12px">
        This cash-basis statement uses posted customer payments and refunds, paid approved expenses, and posted payroll disbursements for the business-wide reporting period. Customer account credits are included in payments received but do not reduce invoice balances until applied. Gross invoiced is shown separately from cash revenue. Recognized but unpaid expenses are disclosed separately and are not included in cash-basis totals.
      </p>
    </div>
  </body>
</html>
`;
}
