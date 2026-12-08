import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";

const SCHEDULER_INTERVAL_MS = 60_000;

export async function processExpiredSubscriptions(now = new Date()) {
  const result = await prisma.subscription.updateMany({
    where: {
      status: "ACTIVE",
      endsAt: { lte: now },
    },
    data: {
      status: "EXPIRED",
    },
  });

  return { subscriptionsExpired: result.count };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

export function startSubscriptionExpiryScheduler() {
  if (schedulerTimer) return;

  const run = () => {
    void processExpiredSubscriptions().then((result) => {
      if (result.subscriptionsExpired > 0) {
        logger.info(
          { count: result.subscriptionsExpired },
          "Expired subscriptions updated.",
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
