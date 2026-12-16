import type { SubscriptionPlan } from "@prisma/client";

export type CalendarDurationUnit = "DAYS" | "WEEKS" | "MONTHS" | "YEARS";

/**
 * Adds a positive calendar duration without relying on the host timezone.
 * Month/year additions clamp to the final valid day of the target month
 * (for example, January 31 + one month becomes February 28/29).
 */
export function addCalendarDuration(
  date: Date,
  value: number,
  unit: CalendarDurationUnit,
): Date {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError("Duration must be a positive whole number");
  }

  const result = new Date(date);

  if (unit === "DAYS" || unit === "WEEKS") {
    result.setUTCDate(result.getUTCDate() + value * (unit === "WEEKS" ? 7 : 1));
    return result;
  }

  if (unit === "MONTHS") {
    const originalDay = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() + value);
    const lastDay = new Date(
      Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
    ).getUTCDate();
    result.setUTCDate(Math.min(originalDay, lastDay));
    return result;
  }

  const originalMonth = result.getUTCMonth();
  const originalDay = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCFullYear(result.getUTCFullYear() + value);
  result.setUTCMonth(originalMonth);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), originalMonth + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(originalDay, lastDay));
  return result;
}

export function addPlanDuration(date: Date, plan: SubscriptionPlan): Date {
  switch (plan) {
    case "DAILY":
      return addCalendarDuration(date, 1, "DAYS");
    case "WEEKLY":
      return addCalendarDuration(date, 1, "WEEKS");
    case "MONTHLY":
      return addCalendarDuration(date, 1, "MONTHS");
    case "QUARTERLY":
      return addCalendarDuration(date, 3, "MONTHS");
    case "YEARLY":
      return addCalendarDuration(date, 1, "YEARS");
  }
}
