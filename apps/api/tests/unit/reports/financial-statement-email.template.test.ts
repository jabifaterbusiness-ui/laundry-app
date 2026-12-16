import { describe, expect, it } from "vitest";
import { renderFinancialStatementEmail } from "../../../src/modules/reports/templates/financial-statement-email.js";
import type { getBusinessFinancialStatement } from "../../../src/modules/reports/business-financial-statement.service.js";

describe("renderFinancialStatementEmail", () => {
  it("shows gross invoiced and lists paid and recognized-unpaid expenses separately", () => {
    const report = {
      revenue: {
        grossPaymentsReceived: 135833,
        refunds: 5000,
        netRevenue: 130833,
      },
      expenses: {
        explicit: 3350000,
        salary: 0,
        total: 3350000,
        byCategory: { UTILITIES: 3350000 },
      },
      profitOrLoss: { amount: -3214167, type: "LOSS" },
      totalOutstandingInvoices: 412323,
      detail: {
        invoices: [{ id: "invoice-1", invoiceNumber: "INV-0001", amount: 538156 }],
        payments: [
          { amount: 125833, source: "INVOICE_PAYMENT" },
          { amount: 10000, source: "CUSTOMER_ACCOUNT_CREDIT" },
        ],
        refunds: [{ id: "refund-1", invoiceId: "invoice-1", amount: 5000, createdAt: new Date("2026-12-05T10:00:00.000Z") }],
        recognizedExpenses: [{
          id: "paid-expense",
          category: "RENT",
          description: "Paid rent",
          amount: 3350000,
          recognizedAt: new Date("2026-12-04T11:33:00.000Z"),
        }],
        unpaidRecognizedExpenses: [{
          id: "unpaid-expense",
          category: "UTILITIES",
          description: "AEDC electricity",
          amount: 304000,
          recognizedAt: new Date("2026-12-04T11:33:00.000Z"),
        }],
        finalizedPayroll: [],
      },
    } as unknown as Awaited<ReturnType<typeof getBusinessFinancialStatement>>;

    const html = renderFinancialStatementEmail({
      businessName: "Laundry Angel Test",
      periodLabel: "December 2026",
      currencyCode: "NGN",
      report,
    });

    expect(html).toContain("Gross invoiced");
    expect(html).toContain("Direct invoice payments (excluding customer account credits)");
    expect(html).toContain("₦125,833");
    expect(html).toContain("₦538,156");
    expect(html).toContain("Refund details");
    expect(html).toContain("INV-0001");
    expect(html).toContain("₦5,000");
    expect(html).toContain("Paid expense details");
    expect(html).toContain("Paid rent");
    expect(html).toContain("Approved and recognized but not marked paid");
    expect(html).toContain("AEDC electricity");
    expect(html).toContain("Recognized but unpaid total");
    expect(html).toContain("₦304,000");
    expect(html).toContain("cash-basis total");
  });
});
