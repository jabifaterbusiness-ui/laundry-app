import { Prisma, type SubscriptionPlan } from "@prisma/client";
import { addPlanDuration } from "./subscription-duration.js";

type Transaction = Prisma.TransactionClient;

export type SubscriptionPeriodView = {
  id: string;
  plan: SubscriptionPlan;
  status: "ACTIVE" | "QUEUED" | "EXPIRED" | "CANCELLED";
  isTrial: boolean;
  startsAt: Date;
  endsAt: Date;
};

export type ResolvedSubscription = {
  id: string;
  businessId: string;
  plan: SubscriptionPlan;
  status: "ACTIVE" | "EXPIRED" | "CANCELLED";
  isTrial: boolean;
  startsAt: Date;
  endsAt: Date;
  cancelAtPeriodEnd: boolean;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  currentPeriodEndsAt: Date | null;
  queuedPeriods: SubscriptionPeriodView[];
};

export async function resolveSubscriptionEntitlement(
  tx: Transaction,
  businessId: string,
  now = new Date(),
): Promise<ResolvedSubscription | null> {
  let subscription = await tx.subscription.findUnique({ where: { businessId } });
  if (!subscription) return null;

  let periods = await tx.subscriptionPeriod.findMany({
    where: { subscriptionId: subscription.id },
    orderBy: [{ startsAt: "asc" }, { createdAt: "asc" }],
  });

  // Defensive fallback for databases where the migration has not yet
  // backfilled a legacy subscription period.
  if (periods.length === 0 && subscription.status !== "CANCELLED") {
    const status = subscription.status === "EXPIRED" || subscription.endsAt <= now
      ? "EXPIRED"
      : subscription.startsAt > now
        ? "QUEUED"
        : "ACTIVE";
    const legacyPeriod = await tx.subscriptionPeriod.create({
      data: {
        businessId,
        subscriptionId: subscription.id,
        plan: subscription.plan,
        status,
        isTrial: subscription.isTrial,
        startsAt: subscription.startsAt,
        endsAt: subscription.endsAt,
      },
    });
    periods = [legacyPeriod];
  }

  const expiredPeriodIds = periods
    .filter(
      (period) =>
        (period.status === "ACTIVE" || period.status === "QUEUED") &&
        period.endsAt <= now,
    )
    .map((period) => period.id);

  if (expiredPeriodIds.length > 0) {
    await tx.subscriptionPeriod.updateMany({
      where: {
        id: { in: expiredPeriodIds },
        status: { in: ["ACTIVE", "QUEUED"] },
      },
      data: { status: "EXPIRED" },
    });
    periods = periods.map((period) =>
      expiredPeriodIds.includes(period.id)
        ? { ...period, status: "EXPIRED" }
        : period,
    );
  }

  let active = periods.find(
    (period) =>
      period.status === "ACTIVE" &&
      period.startsAt <= now &&
      period.endsAt > now,
  );

  if (!active) {
    const due = periods.find(
      (period) =>
        period.status === "QUEUED" &&
        period.startsAt <= now &&
        period.endsAt > now,
    );

    if (due) {
      const activated = await tx.subscriptionPeriod.updateMany({
        where: { id: due.id, status: "QUEUED" },
        data: { status: "ACTIVE" },
      });
      if (activated.count === 1) {
        active = { ...due, status: "ACTIVE" };
        periods = periods.map((period) =>
          period.id === due.id ? { ...period, status: "ACTIVE" } : period,
        );
      } else {
        const refreshed = await tx.subscriptionPeriod.findUnique({
          where: { id: due.id },
        });
        if (refreshed?.status === "ACTIVE") {
          active = refreshed;
          periods = periods.map((period) =>
            period.id === due.id ? refreshed : period,
          );
        }
      }
    }
  }

  const queued = periods.filter(
    (period) => period.status === "QUEUED" && period.endsAt > now,
  );
  const futureOrActive = [
    ...(active ? [active] : []),
    ...queued,
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const firstEntitlement = active ?? queued[0] ?? null;
  const finalEnd = futureOrActive.reduce<Date | null>(
    (latest, period) =>
      !latest || period.endsAt > latest ? period.endsAt : latest,
    null,
  );

  const nextStatus = subscription.status === "CANCELLED"
    ? "CANCELLED"
    : active || queued.length > 0
      ? "ACTIVE"
      : subscription.cancelAtPeriodEnd
        ? "CANCELLED"
        : "EXPIRED";

  const nextStartsAt = active?.startsAt ?? firstEntitlement?.startsAt ?? subscription.startsAt;
  const nextPlan = active?.plan ?? firstEntitlement?.plan ?? subscription.plan;
  const nextEndsAt = finalEnd ?? subscription.endsAt;
  const nextCurrentPeriodEndsAt = active?.endsAt ?? null;
  const nextIsTrial = active?.isTrial ?? firstEntitlement?.isTrial ?? false;

  const needsUpdate =
    subscription.status !== nextStatus ||
    subscription.startsAt.getTime() !== nextStartsAt.getTime() ||
    subscription.endsAt.getTime() !== nextEndsAt.getTime() ||
    (subscription.currentPeriodEndsAt?.getTime() ?? null) !==
      (nextCurrentPeriodEndsAt?.getTime() ?? null) ||
    subscription.plan !== nextPlan ||
    subscription.isTrial !== nextIsTrial ||
    (nextStatus === "CANCELLED" && !subscription.cancelledAt);

  if (needsUpdate) {
    subscription = await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        status: nextStatus,
        startsAt: nextStartsAt,
        endsAt: nextEndsAt,
        currentPeriodEndsAt: nextCurrentPeriodEndsAt,
        plan: nextPlan,
        isTrial: nextIsTrial,
        ...(nextStatus === "CANCELLED"
          ? { cancelledAt: subscription.cancelledAt ?? nextEndsAt }
          : {}),
      },
    });
  }

  return {
    ...subscription,
    queuedPeriods: queued.map((period) => ({
      id: period.id,
      plan: period.plan,
      status: period.status,
      isTrial: period.isTrial,
      startsAt: period.startsAt,
      endsAt: period.endsAt,
    })),
  };
}

export async function prepareSubscriptionPeriod(
  tx: Transaction,
  businessId: string,
  plan: SubscriptionPlan,
  now = new Date(),
  requestedStart?: Date,
) {
  const resolved = await resolveSubscriptionEntitlement(tx, businessId, now);
  const existing = await tx.subscription.findUnique({ where: { businessId } });

  const periods = existing
    ? await tx.subscriptionPeriod.findMany({
        where: {
          subscriptionId: existing.id,
          status: { in: ["ACTIVE", "QUEUED"] },
          endsAt: { gt: now },
        },
        orderBy: [{ endsAt: "desc" }, { startsAt: "desc" }],
      })
    : [];

  const tail = periods[0] ?? null;
  const startsAt = tail
    ? tail.endsAt
    : requestedStart ?? now;
  const endsAt = addPlanDuration(startsAt, plan);
  const periodStatus = startsAt > now ? "QUEUED" : "ACTIVE";
  const currentPeriod = resolved?.currentPeriodEndsAt
    ? periods.find(
        (period) =>
          period.status === "ACTIVE" &&
          period.startsAt <= now &&
          period.endsAt > now,
      )
    : null;
  const firstQueued = periods
    .filter((period) => period.status === "QUEUED")
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];

  const summaryStartsAt = currentPeriod?.startsAt ?? firstQueued?.startsAt ?? startsAt;
  const summaryPlan = currentPeriod?.plan ?? firstQueued?.plan ?? plan;

  const subscription = existing
    ? await tx.subscription.update({
        where: { id: existing.id },
        data: {
          plan: summaryPlan,
          status: "ACTIVE",
          startsAt: summaryStartsAt,
          endsAt,
          currentPeriodEndsAt: currentPeriod?.endsAt ??
            (periodStatus === "ACTIVE" ? endsAt : null),
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          cancellationReason: null,
          isTrial: currentPeriod?.isTrial ?? firstQueued?.isTrial ?? false,
        },
      })
    : await tx.subscription.create({
        data: {
          businessId,
          plan,
          status: "ACTIVE",
          startsAt,
          endsAt,
          currentPeriodEndsAt: periodStatus === "ACTIVE" ? endsAt : null,
          cancelAtPeriodEnd: false,
          isTrial: false,
        },
      });

  return {
    subscription,
    period: {
      businessId,
      subscriptionId: subscription.id,
      plan,
      status: periodStatus,
      isTrial: false,
      startsAt,
      endsAt,
    } as const,
  };
}
