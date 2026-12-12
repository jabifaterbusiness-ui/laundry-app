import { Prisma, type SubscriptionStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import type { CreateSubscriptionInput } from "./subscriptions.validation.js";
import {
  prepareSubscriptionPeriod,
  resolveSubscriptionEntitlement,
} from "./subscription-entitlement-queue.service.js";

export function getSubscriptionStatus(
  endsAt: Date,
  status: SubscriptionStatus,
  now = new Date(),
  cancelAtPeriodEnd = false,
): SubscriptionStatus {
  if (status === "CANCELLED") return "CANCELLED";
  if (endsAt <= now) return cancelAtPeriodEnd ? "CANCELLED" : "EXPIRED";
  if (status === "EXPIRED") return "EXPIRED";
  return "ACTIVE";
}

export async function resolveBusinessSubscription(
  businessId: string,
  now = new Date(),
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(
        (tx) => resolveSubscriptionEntitlement(tx, businessId, now),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      const retryable =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2034" || error.code === "P2002");
      if (!retryable || attempt === 2) throw error;
    }
  }

  return null;
}

export async function getBusinessSubscription(businessId: string) {
  const subscription = await resolveBusinessSubscription(businessId);

  if (!subscription) {
    throw new AppError("Business subscription not found", 404);
  }

  return subscription;
}

export async function createOrRenewSubscription(
  businessId: string,
  input: CreateSubscriptionInput,
) {
  const now = new Date();
  let subscription: Awaited<ReturnType<typeof prepareSubscriptionPeriod>>["subscription"] | null = null;
  let queuedPeriod: Awaited<ReturnType<typeof prepareSubscriptionPeriod>>["period"] | null = null;
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const result = await prisma.$transaction(
        async (tx) => {
          const prepared = await prepareSubscriptionPeriod(
            tx,
            businessId,
            input.plan,
            now,
            input.startsAt,
          );
          await tx.subscriptionPeriod.create({ data: prepared.period });
          return prepared;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      subscription = result.subscription;
      queuedPeriod = result.period;
      break;
    } catch (error) {
      lastError = error;
      const retryable =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2034" || error.code === "P2002");
      if (!retryable || attempt === 2) throw error;
    }
  }

  if (!subscription) {
    throw lastError ?? new AppError("Subscription renewal could not be completed safely", 409);
  }

  await prisma.businessInboxMessage.updateMany({
    where: { sourceSubscriptionId: subscription.id },
    data: { expiresAt: now },
  });

  return { ...subscription, queuedPeriod };
}

export async function requireActiveSubscription(businessId: string) {
  const now = new Date();
  const current = await prisma.subscription.findUnique({
    where: { businessId },
  });

  if (!current) {
    throw new AppError("Business subscription not found", 404);
  }

  // Most requests remain on the fast path. Only a period boundary, a future
  // start, or an expired/cancelled state needs the transactional queue resolver.
  const currentPeriodEndsAt = current.currentPeriodEndsAt ?? current.endsAt;
  if (
    current.status === "ACTIVE" &&
    current.startsAt <= now &&
    currentPeriodEndsAt > now
  ) {
    return {
      ...current,
      currentPeriodEndsAt,
      queuedPeriods: [],
    };
  }

  const subscription = await getBusinessSubscription(businessId);

  if (subscription.startsAt > now) {
    throw new AppError(
      "Business subscription has not started yet. Please try again on or after its start date.",
      402,
    );
  }

  if (
    subscription.status !== "ACTIVE" ||
    !subscription.currentPeriodEndsAt ||
    subscription.currentPeriodEndsAt <= now
  ) {
    throw new AppError(
      "Business subscription has expired. Please renew to continue.",
      402,
    );
  }

  return subscription;
}
