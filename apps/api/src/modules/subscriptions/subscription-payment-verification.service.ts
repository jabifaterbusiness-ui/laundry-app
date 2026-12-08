import { Prisma, type SubscriptionPaymentStatus, type SubscriptionPlan } from "@prisma/client";
import { addPlanDuration } from "./subscription-duration.js";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { AppError } from "../../middleware/error-handler.js";
import { getSubscriptionPaymentProvider } from "./providers/payment-provider.registry.js";
import { sendSubscriptionPaymentConfirmationEmail } from "./subscription-payment-confirmation-email.service.js";


async function activateSubscriptionForVerifiedPayment(
  tx: Prisma.TransactionClient,
  businessId: string,
  plan: SubscriptionPlan,
) {
  const now = new Date();

  const existing = await tx.subscription.findUnique({
    where: { businessId },
  });

  const startsAt =
    existing && existing.endsAt > now ? existing.endsAt : now;

  const endsAt = addPlanDuration(startsAt, plan);

  return tx.subscription.upsert({
    where: { businessId },
    create: {
      businessId,
      plan,
      status: "ACTIVE",
      startsAt,
      endsAt,
    },
    update: {
      plan,
      status: "ACTIVE",
      startsAt,
      endsAt,
    },
  });
}

export async function verifySubscriptionPayment(
  businessId: string,
  intentId: string,
  actorUserId?: string | null,
  correlationId?: string | null,
) {
  const intent = await prisma.subscriptionPaymentIntent.findUnique({
    where: { id: intentId },
  });

  if (!intent) {
    throw new AppError("Subscription payment intent not found", 404);
  }

  if (intent.businessId !== businessId) {
    throw new AppError(
      "Subscription payment intent belongs to another business",
      403,
    );
  }

  if (intent.origin !== "ONLINE") {
    throw new AppError(
      "Offline subscription payment intents require separate reconciliation",
      400,
    );
  }

  if (!intent.providerKey || !intent.paymentMethodKey) {
    throw new AppError(
      "Payment intent is missing its payment provider or payment method",
      400,
    );
  }

  const existingPayment = await prisma.subscriptionPayment.findUnique({
    where: { intentId: intent.id },
  });

  if (existingPayment?.status === "SUCCESSFUL") {
    const subscription = await prisma.subscription.findUnique({
      where: { businessId },
    });

    await sendSubscriptionPaymentConfirmationEmail(
      existingPayment.id,
      actorUserId,
      correlationId,
    );

    return {
      intent,
      payment: existingPayment,
      subscription,
      alreadyProcessed: true,
    };
  }

  const provider = getSubscriptionPaymentProvider(intent.providerKey);

  const verification = await provider.verifyPayment({
    paymentReference: intent.paymentReference,
    providerCheckoutReference: intent.providerCheckoutReference,
    expectedAmount: intent.amount,
    expectedCurrencyCode: intent.currencyCode,
  });

  if (verification.providerKey !== intent.providerKey) {
    throw new AppError(
      "Payment provider returned an unexpected provider identity",
      502,
    );
  }

  if (
    verification.amount !== intent.amount ||
    verification.currencyCode.toUpperCase() !== intent.currencyCode.toUpperCase()
  ) {
    throw new AppError(
      "Verified payment amount or currency does not match the payment intent",
      409,
    );
  }

  if (
    verification.paymentReference &&
    verification.paymentReference !== intent.paymentReference
  ) {
    throw new AppError(
      "Verified payment reference does not match the payment intent",
      409,
    );
  }

  if (
    verification.status === "PENDING" ||
    verification.status === "REQUIRES_VERIFICATION" ||
    verification.status === "FAILED"
  ) {
    const allowedCurrentStatuses: SubscriptionPaymentStatus[] =
      verification.status === "PENDING"
        ? ["CREATED", "PENDING", "PROCESSING"]
        : verification.status === "REQUIRES_VERIFICATION"
          ? ["CREATED", "PENDING", "PROCESSING", "REQUIRES_VERIFICATION"]
          : ["CREATED", "PENDING", "PROCESSING", "REQUIRES_VERIFICATION", "FAILED"];

    // Only advance statuses that are still eligible for this provider result.
    // In particular, never let a delayed non-success result overwrite SUCCESSFUL.
    await prisma.subscriptionPaymentIntent.updateMany({
      where: {
        id: intent.id,
        businessId,
        origin: "ONLINE",
        status: { in: allowedCurrentStatuses },
      },
      data: { status: verification.status },
    });

    const updatedIntent = await prisma.subscriptionPaymentIntent.findUnique({
      where: { id: intent.id },
    });

    if (!updatedIntent) {
      throw new AppError("Subscription payment intent not found", 404);
    }

    // A concurrent verification may have completed successfully while this
    // provider request was in flight. Return that committed payment instead
    // of reporting a stale non-success result.
    if (updatedIntent.status === "SUCCESSFUL") {
      const successfulPayment = await prisma.subscriptionPayment.findUnique({
        where: { intentId: intent.id },
      });

      if (successfulPayment?.status !== "SUCCESSFUL") {
        throw new AppError(
          "Successful subscription payment record could not be confirmed",
          409,
        );
      }

      const subscription = await prisma.subscription.findUnique({
        where: { businessId },
      });

      await sendSubscriptionPaymentConfirmationEmail(
        successfulPayment.id,
        actorUserId,
        correlationId,
      );

      return {
        intent: updatedIntent,
        payment: successfulPayment,
        subscription,
        alreadyProcessed: true,
      };
    }

    return {
      intent: updatedIntent,
      payment: null,
      subscription: null,
      alreadyProcessed: false,
    };
  }

  if (verification.status !== "SUCCESSFUL") {
    throw new AppError("Unsupported payment verification status", 502);
  }

  const runActivationTransaction = () =>
    prisma.$transaction(
      async (tx) => {
        const currentIntent = await tx.subscriptionPaymentIntent.findUnique({
          where: { id: intent.id },
        });

        if (!currentIntent) {
          throw new AppError("Subscription payment intent not found", 404);
        }

        const alreadyRecorded = await tx.subscriptionPayment.findUnique({
          where: { intentId: currentIntent.id },
        });

        if (alreadyRecorded?.status === "SUCCESSFUL") {
          const subscription = await tx.subscription.findUnique({
            where: { businessId },
          });

          return {
            intent: currentIntent,
            payment: alreadyRecorded,
            subscription,
            alreadyProcessed: true,
          };
        }

        const subscription = await activateSubscriptionForVerifiedPayment(
          tx,
          businessId,
          currentIntent.plan,
        );

        const payment = await tx.subscriptionPayment.create({
          data: {
            businessId,
            subscriptionId: subscription.id,
            intentId: currentIntent.id,
            paymentReference: currentIntent.paymentReference,
            providerTransactionId: verification.providerTransactionId,
            providerKey: currentIntent.providerKey!,
            paymentMethodKey:
              verification.paymentMethodKey ?? currentIntent.paymentMethodKey!,
            amount: currentIntent.amount,
            currencyCode: currentIntent.currencyCode,
            status: "SUCCESSFUL",
            receivedAt: verification.receivedAt ?? new Date(),
            verifiedAt: new Date(),
            idempotencyKey: currentIntent.idempotencyKey,
            ...(verification.raw
              ? { metadata: { providerVerification: verification.raw } }
              : {}),
          },
        });

        const updatedIntent = await tx.subscriptionPaymentIntent.update({
          where: { id: currentIntent.id },
          data: { status: "SUCCESSFUL" },
        });

        return {
          intent: updatedIntent,
          payment,
          subscription,
          alreadyProcessed: false,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
    );

  let result: Awaited<ReturnType<typeof runActivationTransaction>> | null =
    null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      result = await runActivationTransaction();
      break;
    } catch (error) {
      const retryable =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2034" || error.code === "P2002");

      if (!retryable || attempt === 2) {
        throw error;
      }

      const existingPayment = await prisma.subscriptionPayment.findUnique({
        where: { intentId: intent.id },
      });

      if (existingPayment?.status === "SUCCESSFUL") {
        const latestIntent = await prisma.subscriptionPaymentIntent.findUnique({
          where: { id: intent.id },
        });

        if (!latestIntent || latestIntent.status !== "SUCCESSFUL") {
          throw new AppError(
            "Successful subscription payment intent could not be confirmed",
            409,
          );
        }

        const subscription = await prisma.subscription.findUnique({
          where: { businessId },
        });

        result = {
          intent: latestIntent,
          payment: existingPayment,
          subscription,
          alreadyProcessed: true,
        };
        break;
      }
    }
  }

  if (!result) {
    throw new AppError(
      "Payment verification could not be completed safely",
      409,
    );
  }

  await recordAuditEvent({
    action: "subscription.payment.verified",
    entityType: "SubscriptionPayment",
    entityId: result.payment.id,
    businessId,
    actorUserId: actorUserId ?? null,
    correlationId: correlationId ?? null,
    metadata: {
      paymentReference: result.payment.paymentReference,
      providerKey: result.payment.providerKey,
      providerTransactionId: result.payment.providerTransactionId,
      paymentMethodKey: result.payment.paymentMethodKey,
      amount: result.payment.amount,
      currencyCode: result.payment.currencyCode,
      subscriptionId: result.subscription?.id,
      subscriptionPlan: result.subscription?.plan,
      subscriptionEndsAt: result.subscription?.endsAt,
    },
  });

  await sendSubscriptionPaymentConfirmationEmail(
    result.payment.id,
    actorUserId,
    correlationId,
  );

  return result;
}
