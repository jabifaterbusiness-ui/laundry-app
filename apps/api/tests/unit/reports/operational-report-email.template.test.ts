import { describe, expect, it } from "vitest";
import { renderOperationalReportEmail } from "../../../src/modules/reports/templates/operational-report-email.js";
import type { getDashboardReport } from "../../../src/modules/reports/reports.service.js";

describe("renderOperationalReportEmail", () => {
  it("includes both the drop-off count and total received-order value", () => {
    const report = {
      period: { from: "2026-01-01T00:00:00.000Z", to: "2026-12-15T00:00:00.000Z" },
      orders: { total: 30, orderValue: 538156, completed: 20, cancelled: 1, completionRate: 69 },
      invoices: {
        total: 29, totalAmount: 538156, collectedAmount: 135833,
        outstandingAmount: 412323, collectionRate: 25.2, collectionStatement: [],
        outstandingByYearMonth: {},
      },
      payments: {
        received: 135833, accountCredits: 0, accountApplied: 0, refunded: 0,
        netReceived: 135833, byMethod: { CASH: 135833, POS: 0, TRANSFER: 0, PAY_FROM_ACCOUNT: 0 },
      },
      expenses: { total: 0, items: [] },
      pickup: { pickedUpCount: 0, unpickedCount: 0, totalGarments: 0 },
      customers: { active: 6496 },
      inventory: { stockItems: 0, movements: 111 },
      managementInsights: [],
    } as unknown as Awaited<ReturnType<typeof getDashboardReport>>;

    const html = renderOperationalReportEmail({
      businessName: "Laundry Angel Test",
      branchName: "Main Branch",
      currencyCode: "NGN",
      periodLabel: "1 January – 15 December 2026",
      report,
    });

    expect(html).toContain("Drop-offs / received orders");
    expect(html).toContain(">30<");
    expect(html).toContain("Total received-order value (paid and unpaid)");
    expect(html).toContain("₦538,156");
  });
});
