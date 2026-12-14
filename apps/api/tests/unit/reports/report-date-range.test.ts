import { describe, expect, it } from "vitest";
import { dateOnlyInTimeZone, normalizeReportDateRange } from "../../../src/modules/reports/report-date-range.js";
import { operationalReportEmailSchema } from "../../../src/modules/reports/reports.validation.js";

describe("normalizeReportDateRange", () => {
  it("uses business-local midnight and includes the complete selected end date", () => {
    const range = normalizeReportDateRange(
      { from: new Date("2026-12-10T00:00:00.000Z"), to: new Date("2026-12-10T00:00:00.000Z") },
      { from: "2026-12-10", to: "2026-12-10" },
      "Africa/Lagos",
    );
    expect(range.from?.toISOString()).toBe("2026-12-09T23:00:00.000Z");
    expect(range.to?.toISOString()).toBe("2026-12-10T22:59:59.999Z");
  });

  it("preserves explicit timestamp ranges", () => {
    const from = new Date("2026-12-10T09:30:00.000Z");
    const to = new Date("2026-12-10T12:45:00.000Z");
    expect(normalizeReportDateRange({ from, to }, { from: from.toISOString(), to: to.toISOString() }, "Africa/Lagos"))
      .toEqual({ from, to });
  });

  it("falls back to Africa/Lagos for an invalid business timezone", () => {
    const range = normalizeReportDateRange(
      { from: new Date("2026-12-10T00:00:00.000Z"), to: new Date("2026-12-10T00:00:00.000Z") },
      { from: "2026-12-10", to: "2026-12-10" },
      "Invalid/Timezone",
    );
    expect(range.from?.toISOString()).toBe("2026-12-09T23:00:00.000Z");
    expect(range.to?.toISOString()).toBe("2026-12-10T22:59:59.999Z");
  });

  it("rejects impossible calendar dates", () => {
    expect(() => normalizeReportDateRange(
      { from: new Date("2026-03-03T00:00:00.000Z") },
      { from: "2026-02-31" },
      "Africa/Lagos",
    )).toThrow("valid calendar dates");
  });
});


describe("all-time operational report ranges", () => {
  it("derives calendar dates in the business timezone", () => {
    expect(dateOnlyInTimeZone(new Date("2026-12-13T23:30:00.000Z"), "Africa/Lagos"))
      .toBe("2026-12-14");
  });

  it("accepts both dates omitted for all available data", () => {
    expect(operationalReportEmailSchema.parse({ recipientEmail: "finance@example.com" }))
      .toEqual({ recipientEmail: "finance@example.com" });
  });

  it("rejects a partially specified date range", () => {
    expect(operationalReportEmailSchema.safeParse({
      recipientEmail: "finance@example.com",
      from: "2026-12-01",
    }).success).toBe(false);
  });
});
