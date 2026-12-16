import { z } from "zod";
import type { SubscriptionPlan } from "@prisma/client";

export const createSubscriptionSchema = z.object({
  plan: z.enum(["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]),
  startsAt: z.coerce.date().optional(),
});

// Internal subscription entitlement operations also accept DAILY for
// platform-admin grants. Public purchase requests remain restricted by the
// Zod schema above.
export type CreateSubscriptionInput = {
  plan: SubscriptionPlan;
  startsAt?: Date;
};
