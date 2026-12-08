import type { SubscriptionPlan } from "@prisma/client";

export function addPlanDuration(date: Date, plan: SubscriptionPlan): Date {
  const result = new Date(date);

  switch (plan) {
    case "WEEKLY":
      result.setUTCDate(result.getUTCDate() + 7);
      break;

    case "MONTHLY":
    case "QUARTERLY": {
      const months = plan === "MONTHLY" ? 1 : 3;
      const originalDay = result.getUTCDate();

      result.setUTCDate(1);
      result.setUTCMonth(result.getUTCMonth() + months);

      const lastDayOfTargetMonth = new Date(
        Date.UTC(
          result.getUTCFullYear(),
          result.getUTCMonth() + 1,
          0,
        ),
      ).getUTCDate();

      result.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
      break;
    }

    case "YEARLY": {
      const originalMonth = result.getUTCMonth();
      const originalDay = result.getUTCDate();

      result.setUTCDate(1);
      result.setUTCFullYear(result.getUTCFullYear() + 1);
      result.setUTCMonth(originalMonth);

      const lastDayOfTargetMonth = new Date(
        Date.UTC(
          result.getUTCFullYear(),
          originalMonth + 1,
          0,
        ),
      ).getUTCDate();

      result.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
      break;
    }
  }

  return result;
}
