import {
  ApiError,
  NetworkError,
} from "./api-client.js";
import {
  createSubscriptionPaymentIntent,
  getSubscriptionPaymentIntent,
  initializeSubscriptionPayment,
  reconcileOfflineSubscriptionPayment,
} from "./subscriptions-api.js";
import {
  listOfflineSubscriptionPayments,
  updateOfflineSubscriptionPayment,
} from "./offline-subscription-payment-queue.js";

export interface ReplayOfflineSubscriptionPaymentContext {
  businessId: string;
  actorUserId: string;
  accessToken: string;
}

export interface ReplayOfflineSubscriptionPaymentResult {
  processed: number;
  ready: number;
  completed: number;
  failed: number;
}

let replayRunning = false;

function isTemporaryFailure(error: unknown) {
  return (
    error instanceof NetworkError ||
    (error instanceof ApiError && error.status >= 500)
  );
}

const MANUAL_REVIEW_MESSAGE =
  "Payment initialization may have reached the provider, but its result could not be confirmed. Do not start another checkout until the payment has been checked with the provider.";

async function replayOne(
  entry: Awaited<ReturnType<typeof listOfflineSubscriptionPayments>>[number],
  context: ReplayOfflineSubscriptionPaymentContext,
): Promise<"READY" | "COMPLETED" | "FAILED"> {
  if (entry.id === undefined) {
    return "FAILED";
  }

  let initializationAttempted =
    entry.providerInitializationAttempted ?? false;

  await updateOfflineSubscriptionPayment(entry.id, {
    status: "SYNCING",
    attemptCount: entry.attemptCount + 1,
    lastAttemptAt: Date.now(),
    lastError: null,
  });

  try {
    // Reuse the saved intent when available. If the original create response
    // was lost, the backend's idempotency key returns the same intent.
    let intent = entry.intentId
      ? await getSubscriptionPaymentIntent(context.accessToken, entry.intentId)
      : await createSubscriptionPaymentIntent(context.accessToken, {
          plan: entry.plan,
          origin: "OFFLINE",
          idempotencyKey: entry.idempotencyKey,
          providerKey: entry.providerKey,
          paymentMethodKey: entry.paymentMethodKey,
        });

    // Save the server identity before reconciliation or provider calls.
    await updateOfflineSubscriptionPayment(entry.id, {
      intentId: intent.id,
      paymentReference: intent.paymentReference,
    });

    if (
      intent.amount !== entry.amount ||
      intent.currencyCode !== entry.currencyCode
    ) {
      throw new Error(
        "The configured subscription price changed while this payment was offline. Review the current price before paying.",
      );
    }

    if (intent.status === "SUCCESSFUL") {
      await updateOfflineSubscriptionPayment(entry.id, {
        status: "COMPLETED",
        intentId: intent.id,
        paymentReference: intent.paymentReference,
        lastError: null,
      });
      return "COMPLETED";
    }

    if (intent.origin === "OFFLINE") {
      intent = await reconcileOfflineSubscriptionPayment(
        context.accessToken,
        {
          intentId: intent.id,
          providerKey: entry.providerKey,
          paymentMethodKey: entry.paymentMethodKey,
        },
      );

      await updateOfflineSubscriptionPayment(entry.id, {
        intentId: intent.id,
        paymentReference: intent.paymentReference,
      });

      if (intent.status === "SUCCESSFUL") {
        await updateOfflineSubscriptionPayment(entry.id, {
          status: "COMPLETED",
          intentId: intent.id,
          paymentReference: intent.paymentReference,
          lastError: null,
        });
        return "COMPLETED";
      }
    }

    // A recovered online intent with a checkout URL is already initialized.
    if (
      intent.origin === "ONLINE" &&
      (intent.status === "PENDING" || intent.status === "PROCESSING") &&
      intent.providerCheckoutUrl
    ) {
      await updateOfflineSubscriptionPayment(entry.id, {
        status: "READY",
        intentId: intent.id,
        paymentReference: intent.paymentReference,
        providerCheckoutUrl: intent.providerCheckoutUrl,
        providerInitializationAttempted: initializationAttempted,
        lastError: null,
      });
      return "READY";
    }

    if (intent.origin !== "ONLINE" || intent.status !== "CREATED") {
      throw new Error(
        `The payment intent is in ${intent.status} status. Check its payment status before attempting another checkout.`,
      );
    }

    // This flag is committed before the provider request. If the response is
    // lost, subsequent replay must reconcile/inspect, never initialize again.
    if (initializationAttempted) {
      throw new Error(MANUAL_REVIEW_MESSAGE);
    }

    await updateOfflineSubscriptionPayment(entry.id, {
      providerInitializationAttempted: true,
    });
    initializationAttempted = true;

    const initialized = await initializeSubscriptionPayment(
      context.accessToken,
      intent.id,
    );

    if (!initialized.providerCheckoutUrl) {
      throw new Error(MANUAL_REVIEW_MESSAGE);
    }

    await updateOfflineSubscriptionPayment(entry.id, {
      status: "READY",
      intentId: initialized.id,
      paymentReference: initialized.paymentReference,
      providerCheckoutUrl: initialized.providerCheckoutUrl,
      providerInitializationAttempted: true,
      lastError: null,
    });

    return "READY";
  } catch (error) {
    if (isTemporaryFailure(error)) {
      // Keep an attempted initialization in SYNCING so the next pass checks
      // the authoritative intent. It must not fall back to PENDING/re-init.
      await updateOfflineSubscriptionPayment(entry.id, {
        status: initializationAttempted ? "SYNCING" : "PENDING",
        providerInitializationAttempted: initializationAttempted,
        lastError: initializationAttempted
          ? "Unable to confirm the provider response yet. The payment will be checked again without starting another checkout."
          : error instanceof Error
            ? error.message
            : "Temporary payment sync failure",
      });
      return "FAILED";
    }

    await updateOfflineSubscriptionPayment(entry.id, {
      status: "FAILED",
      providerInitializationAttempted: initializationAttempted,
      lastError:
        initializationAttempted
          ? MANUAL_REVIEW_MESSAGE
          : error instanceof Error
            ? error.message
            : "Unable to synchronize the offline subscription payment",
    });

    return "FAILED";
  }
}

export async function replayOfflineSubscriptionPaymentQueue(
  context: ReplayOfflineSubscriptionPaymentContext,
): Promise<ReplayOfflineSubscriptionPaymentResult> {
  if (replayRunning) {
    return {
      processed: 0,
      ready: 0,
      completed: 0,
      failed: 0,
    };
  }

  replayRunning = true;

  try {
    const [pendingEntries, syncingEntries] = await Promise.all([
      listOfflineSubscriptionPayments(context.businessId, "PENDING"),
      listOfflineSubscriptionPayments(context.businessId, "SYNCING"),
    ]);

    const eligibleEntries = [
      ...pendingEntries,
      ...syncingEntries,
    ].filter((entry) => entry.actorUserId === context.actorUserId);

    const uniqueEntries = Array.from(
      new Map(
        eligibleEntries
          .filter((entry) => entry.id !== undefined)
          .map((entry) => [entry.id, entry]),
      ).values(),
    );
    uniqueEntries.sort((a, b) => a.createdAt - b.createdAt);

    const result: ReplayOfflineSubscriptionPaymentResult = {
      processed: uniqueEntries.length,
      ready: 0,
      completed: 0,
      failed: 0,
    };

    for (const entry of uniqueEntries) {
      const status = await replayOne(entry, context);

      if (status === "READY") {
        result.ready += 1;
      } else if (status === "COMPLETED") {
        result.completed += 1;
      } else {
        result.failed += 1;
      }
    }

    return result;
  } finally {
    replayRunning = false;
  }
}
