import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { resolveSubscriptionEntitlement } from "./subscription-entitlement-queue.service.js";

const SCHEDULER_INTERVAL_MS = 60_000;

export async function processExpiredSubscriptions(now = new Date()) {
  const dueBusinesses = await prisma.subscriptionPeriod.findMany({
    where: {
      status: { in: ["ACTIVE", "QUEUED"] },
      OR: [
        { endsAt: { lte: now } },
        { status: "QUEUED", startsAt: { lte: now }, endsAt: { gt: now } },
      ],
    },
    select: { businessId: true },
    distinct: ["businessId"],
  });

  let subscriptionsExpired = 0;
  let subscriptionsCancelled = 0;
  let queuedPeriodsActivated = 0;

  for (const { businessId } of dueBusinesses) {
    const resolved = await prisma.$transaction(
      (tx) => resolveSubscriptionEntitlement(tx, businessId, now),
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    if (!resolved) continue;

    if (resolved.status === "EXPIRED") subscriptionsExpired += 1;
    if (resolved.status === "CANCELLED") subscriptionsCancelled += 1;
    if (resolved.currentPeriodEndsAt && resolved.currentPeriodEndsAt > now) {
      queuedPeriodsActivated += 1;
    }
  }

  return {
    subscriptionsExpired,
    subscriptionsCancelled,
    queuedPeriodsActivated,
  };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

export function startSubscriptionExpiryScheduler() {
  if (schedulerTimer) return;

  const run = () => {
    void processExpiredSubscriptions().then((result) => {
      if (
        result.subscriptionsExpired > 0 ||
        result.subscriptionsCancelled > 0 ||
        result.queuedPeriodsActivated > 0
      ) {
        logger.info(
          {
            expired: result.subscriptionsExpired,
            cancelled: result.subscriptionsCancelled,
            queuedPeriodsActivated: result.queuedPeriodsActivated,
          },
          "Subscription entitlement handover processing completed.",
        );
      }
    }).catch((error) => {
      logger.error(
        { errorType: error instanceof Error ? error.name : "UnknownError" },
        "Subscription expiry scheduler failed.",
      );
    });
  };

  schedulerTimer = setInterval(run, SCHEDULER_INTERVAL_MS);
  schedulerTimer.unref?.();

  run();

  logger.info("Subscription expiry scheduler started.");
}

export function stopSubscriptionExpiryScheduler() {
  if (!schedulerTimer) return;

  clearInterval(schedulerTimer);
  schedulerTimer = null;
}
