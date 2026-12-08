import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";

const SCHEDULER_INTERVAL_MS = 60_000;

export async function processExpiredSubscriptions(now = new Date()) {
  const [expired, cancelled] = await Promise.all([
    prisma.subscription.updateMany({
      where: {
        status: "ACTIVE",
        endsAt: { lte: now },
        cancelAtPeriodEnd: false,
      },
      data: {
        status: "EXPIRED",
      },
    }),
    prisma.subscription.updateMany({
      where: {
        status: "ACTIVE",
        endsAt: { lte: now },
        cancelAtPeriodEnd: true,
      },
      data: {
        status: "CANCELLED",
        cancelledAt: now,
      },
    }),
  ]);

  return {
    subscriptionsExpired: expired.count,
    subscriptionsCancelled: cancelled.count,
  };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

export function startSubscriptionExpiryScheduler() {
  if (schedulerTimer) return;

  const run = () => {
    void processExpiredSubscriptions().then((result) => {
      if (result.subscriptionsExpired > 0 || result.subscriptionsCancelled > 0) {
        logger.info(
          {
            expired: result.subscriptionsExpired,
            cancelled: result.subscriptionsCancelled,
          },
          "Subscription expiry processing completed.",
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
