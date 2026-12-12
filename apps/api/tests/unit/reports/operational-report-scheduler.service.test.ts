import { describe, expect, it } from "vitest";
import {
  isOperationalReportDeliveryComplete,
  isOperationalReportScheduleDue,
  previousPeriod,
} from "../../../src/modules/reports/operational-report-scheduler.service.js";

const config = {
  dailyHour: 8, dailyMinute: 0,
  monthlyDayOfMonth: 5, monthlyHour: 8, monthlyMinute: 0,
  annualMonth: 12, annualDayOfMonth: 5, annualHour: 8, annualMinute: 0,
};

describe("operational report delivery deduplication", () => {
  it("skips a pending delivery while its recent attempt is in progress", () => {
    const now = new Date("2026-12-12T10:00:00.000Z");
    expect(isOperationalReportDeliveryComplete({
      status: "PENDING",
      retryable: false,
      attemptCount: 1,
      lastAttemptAt: new Date("2026-12-12T09:55:00.000Z"),
    }, now)).toBe(true);
  });

  it("allows a new pending delivery that has not been attempted", () => {
    expect(isOperationalReportDeliveryComplete({
      status: "PENDING",
      retryable: false,
      attemptCount: 0,
      lastAttemptAt: null,
    })).toBe(false);
  });

  it("allows a pending delivery to recover after the retry window", () => {
    const now = new Date("2026-12-12T10:00:00.000Z");
    expect(isOperationalReportDeliveryComplete({
      status: "PENDING",
      retryable: false,
      attemptCount: 1,
      lastAttemptAt: new Date("2026-12-12T09:40:00.000Z"),
    }, now)).toBe(false);
  });
});

describe("operational report schedule periods", () => {
  it("uses the business timezone for daily delivery eligibility and period boundaries", () => {
    const now = new Date("2026-12-11T08:00:00.000Z");
    expect(isOperationalReportScheduleDue("DAILY", now, "Africa/Lagos", config)).toBe(true);
    expect(previousPeriod("DAILY", now, "Africa/Lagos")).toEqual({
      from: new Date("2026-12-09T23:00:00.000Z"), to: new Date("2026-12-10T23:00:00.000Z"), label: "2026-12-10",
    });
  });
  it("sends the prior complete month only after the configured local date and time", () => {
    const before = new Date("2026-12-05T06:59:00.000Z");
    const due = new Date("2026-12-05T07:00:00.000Z");
    expect(isOperationalReportScheduleDue("MONTHLY", before, "Africa/Lagos", config)).toBe(false);
    expect(isOperationalReportScheduleDue("MONTHLY", due, "Africa/Lagos", config)).toBe(true);
    expect(previousPeriod("MONTHLY", due, "Africa/Lagos")).toEqual({
      from: new Date("2026-10-31T23:00:00.000Z"), to: new Date("2026-11-30T23:00:00.000Z"), label: "November 2026",
    });
  });
  it("sends the prior complete year after the configured local annual date and time", () => {
    const due = new Date("2026-12-05T07:00:00.000Z");
    expect(isOperationalReportScheduleDue("ANNUAL", due, "Africa/Lagos", config)).toBe(true);
    expect(previousPeriod("ANNUAL", due, "Africa/Lagos")).toEqual({
      from: new Date("2024-12-31T23:00:00.000Z"), to: new Date("2025-12-31T23:00:00.000Z"), label: "2025",
    });
  });
});
