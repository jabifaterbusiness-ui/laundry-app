import { describe, expect, it } from "vitest";
import type { SubscriptionPlan } from "@prisma/client";
import { addPlanDuration } from "../../src/modules/subscriptions/subscription-duration.js";

describe("addPlanDuration", () => {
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
