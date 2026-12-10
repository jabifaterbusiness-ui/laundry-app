import { describe, expect, it } from "vitest";
import { renderFinancialStatementEmail } from "../../../src/modules/reports/templates/financial-statement-email.js";

const report = {
  revenue: { grossInvoiced: 100000, refunds: 5000, netRevenue: 95000 },
  expenses: { explicit: 20000, salary: 10000, total: 30000, byCategory: { RENT: 20000, SALARY: 10000 } },
  profitOrLoss: { amount: 65000, type: "PROFIT" as const },
} as never;

describe("financial statement email branding", () => {
  it("renders an uploaded business logo as an inline CID attachment", () => {
    const html = renderFinancialStatementEmail({
      businessName: "LaundryAngel Demo",
      businessLogoContentId: "business-logo",
      businessLogoUrl: "http://localhost:4000/api/v1/businesses/logo",
      businessAddress: "Minna",
      businessPhone: "08000000000",
      businessEmail: "owner@example.com",
      brandPrimaryColor: "#123456",
      brandAccentColor: "#abcdef",
      periodLabel: "November 2026",
      currencyCode: "NGN",
      report,
    });

    expect(html).toContain('src="cid:business-logo"');
    expect(html).toContain("LaundryAngel Demo");
    expect(html).toContain("Minna");
    expect(html).not.toContain('src="http://localhost:4000/api/v1/businesses/logo"');
  });

  it("allows only public HTTPS logo URLs when no inline attachment is supplied", () => {
    const html = renderFinancialStatementEmail({
      businessName: "LaundryAngel Demo",
      businessLogoUrl: "https://cdn.example.com/logo.png",
      periodLabel: "November 2026",
      currencyCode: "NGN",
      report,
    });

    expect(html).toContain('src="https://cdn.example.com/logo.png"');
  });
});
