import { describe, expect, it } from "vitest";
import type { SubscriptionPlan } from "@prisma/client";
import { addCalendarDuration, addPlanDuration } from "../../src/modules/subscriptions/subscription-duration.js";

describe("addCalendarDuration for first-use free access", () => {
  it("adds one, two, three and four exact weeks", () => {
    const start = new Date("2026-12-16T08:15:30.000Z");
    for (const weeks of [1, 2, 3, 4]) {
      expect(addCalendarDuration(start, weeks, "WEEKS")).toEqual(
        new Date(start.getTime() + weeks * 7 * 24 * 60 * 60 * 1000),
      );
    }
  });

  it("adds one day exactly for a one-day new-business free-access period", () => {
    const start = new Date("2026-12-16T08:15:30.000Z");
    expect(addCalendarDuration(start, 1, "DAYS")).toEqual(new Date("2026-12-17T08:15:30.000Z"));
    expect(addCalendarDuration(start, 7, "DAYS")).toEqual(new Date("2026-12-23T08:15:30.000Z"));
  });

  it("adds calendar months without converting months to a fixed number of days", () => {
    const start = new Date("2027-01-31T10:00:00.000Z");
    expect(addCalendarDuration(start, 1, "MONTHS")).toEqual(new Date("2027-02-28T10:00:00.000Z"));
    expect(addCalendarDuration(start, 2, "MONTHS")).toEqual(new Date("2027-03-31T10:00:00.000Z"));
    expect(addCalendarDuration(start, 3, "MONTHS")).toEqual(new Date("2027-04-30T10:00:00.000Z"));
  });

  it("adds exact calendar years and clamps leap-day expiry safely", () => {
    expect(addCalendarDuration(new Date("2024-02-29T12:00:00.000Z"), 1, "YEARS"))
      .toEqual(new Date("2025-02-28T12:00:00.000Z"));
    expect(addCalendarDuration(new Date("2024-02-29T12:00:00.000Z"), 2, "YEARS"))
      .toEqual(new Date("2026-02-28T12:00:00.000Z"));
  });

  it("rejects zero, negative and fractional trial durations", () => {
    for (const value of [0, -1, 1.5]) {
      expect(() => addCalendarDuration(new Date("2026-12-16T00:00:00.000Z"), value, "WEEKS"))
        .toThrow(RangeError);
    }
  });
});

describe("addPlanDuration", () => {
  it("adds exactly one calendar day for a daily platform-admin grant", () => {
    expect(addPlanDuration(new Date("2026-12-16T10:30:00.000Z"), "DAILY" as SubscriptionPlan))
      .toEqual(new Date("2026-12-17T10:30:00.000Z"));
  });

  it("adds exactly seven calendar days for a weekly plan", () => {
    expect(
      addPlanDuration(
        new Date("2026-09-15T10:30:00.000Z"),
        "WEEKLY" as SubscriptionPlan,
      ),
    ).toEqual(new Date("2026-09-22T10:30:00.000Z"));
  });

  it("clamps January 31 to the final day of February", () => {
    expect(
      addPlanDuration(
        new Date("2027-01-31T10:30:00.000Z"),
        "MONTHLY" as SubscriptionPlan,
      ),
    ).toEqual(new Date("2027-02-28T10:30:00.000Z"));
  });

  it("preserves the original day when the target month supports it", () => {
    expect(
      addPlanDuration(
        new Date("2027-01-15T10:30:00.000Z"),
        "MONTHLY" as SubscriptionPlan,
      ),
    ).toEqual(new Date("2027-02-15T10:30:00.000Z"));
  });

  it("clamps a quarterly renewal to the final day of the target month", () => {
    expect(
      addPlanDuration(
        new Date("2026-11-30T10:30:00.000Z"),
        "QUARTERLY" as SubscriptionPlan,
      ),
    ).toEqual(new Date("2027-02-28T10:30:00.000Z"));
  });

  it("clamps a leap-day yearly renewal to February 28 in a non-leap year", () => {
    expect(
      addPlanDuration(
        new Date("2024-02-29T10:30:00.000Z"),
        "YEARLY" as SubscriptionPlan,
      ),
    ).toEqual(new Date("2025-02-28T10:30:00.000Z"));
  });
});
