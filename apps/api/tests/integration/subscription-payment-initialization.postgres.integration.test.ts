import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/lib/prisma.js";
import {
  registerSubscriptionPaymentProvider,
} from "../../src/modules/subscriptions/providers/payment-provider.registry.js";
import { initializeSubscriptionPayment } from "../../src/modules/subscriptions/subscription-payment-initialization.service.js";
import type { SubscriptionPaymentProvider } from "../../src/modules/subscriptions/providers/payment-provider.types.js";

const isolatedDescribe = process.env.LA_SYNC_ISOLATED_PG === "1" ? describe : describe.skip;
const normalizePath = (value: string) =>
  value.replaceAll("\\", "/").replace(/\/+$/u, "").toLocaleLowerCase();
const disposableClusterPath =
  /\/temp\/la-sync-(?:db|final)-review-[a-f0-9]{32}\/data$/u;

isolatedDescribe("subscription payment initialization against isolated PostgreSQL", () => {
  const tag = `payment-race-${crypto.randomUUID()}`;
  const providerKey = "postgres-payment-race-test";
  let businessId: string;
  let intentId: string;

  const providerInitialize = vi.fn(async () => ({
    providerKey,
    providerCheckoutReference: `checkout-${crypto.randomUUID()}`,
    checkoutUrl: "https://example.invalid/isolated-checkout",
    status: "PENDING" as const,
  }));

  const provider: SubscriptionPaymentProvider = {
    providerKey,
    initializePayment: providerInitialize,
    verifyPayment: async () => {
      throw new Error("Verification is not used by this initialization test.");
    },
  };

  beforeAll(async () => {
    const expectedDatabase = process.env.LA_SYNC_EXPECTED_DATABASE;
    const expectedPort = Number(process.env.LA_SYNC_EXPECTED_PORT);
    const expectedDataDirectory = process.env.LA_SYNC_EXPECTED_DATA_DIR;
    const expectedServerAddress = process.env.LA_SYNC_EXPECTED_SERVER_ADDRESS;
    const databaseUrl = process.env.DATABASE_URL;

    if (
      !expectedDatabase ||
      !Number.isInteger(expectedPort) ||
      !expectedDataDirectory ||
      !expectedServerAddress ||
      !databaseUrl
    ) {
      throw new Error("Isolated PostgreSQL identity variables are required.");
    }

    const parsedUrl = new URL(databaseUrl);
    const normalizedDataDirectory = normalizePath(expectedDataDirectory);

    if (
      parsedUrl.hostname !== "127.0.0.1" ||
      Number(parsedUrl.port) !== expectedPort ||
      parsedUrl.pathname.slice(1) !== expectedDatabase ||
      !disposableClusterPath.test(normalizedDataDirectory) ||
      normalizedDataDirectory.includes("laundryangel-batch2-acceptance")
    ) {
      throw new Error("The connection does not match the verified disposable PostgreSQL target.");
    }

    await prisma.$connect();

    const identity = await prisma.$queryRaw<Array<{
      database: string;
      host: string;
      port: number;
      role: string;
      dataDirectory: string;
    }>>`
      SELECT current_database() AS database,
             host(inet_server_addr()) AS host,
             inet_server_port() AS port,
             current_user AS role,
             current_setting('data_directory') AS "dataDirectory"
    `;

    const actual = identity[0];

    if (
      !actual ||
      actual.database !== expectedDatabase ||
      actual.host !== expectedServerAddress ||
      actual.port !== expectedPort ||
      actual.role !== "la_verify_admin" ||
      normalizePath(actual.dataDirectory) !== normalizedDataDirectory
    ) {
      await prisma.$disconnect();
      throw new Error(
        `PostgreSQL identity verification failed; no fixtures were written. Expected: ${JSON.stringify({
          database: expectedDatabase,
          host: expectedServerAddress,
          port: expectedPort,
          role: "la_verify_admin",
          dataDirectory: normalizedDataDirectory,
        })}; actual: ${JSON.stringify(actual)}`,
      );
    }

    const business = await prisma.business.create({
      data: {
        name: `${tag} Business`,
        slug: tag,
        email: "isolated-payment-owner@example.invalid",
      },
      select: { id: true },
    });
    businessId = business.id;

    const intent = await prisma.subscriptionPaymentIntent.create({
      data: {
        businessId,
        plan: "MONTHLY",
        amount: 15000,
        currencyCode: "NGN",
        paymentReference: `${tag}-reference`,
        idempotencyKey: `${tag}-idempotency`,
        origin: "ONLINE",
        status: "CREATED",
        providerKey,
        paymentMethodKey: "card",
      },
      select: { id: true },
    });
    intentId = intent.id;

    registerSubscriptionPaymentProvider(provider);
  }, 30000);

  afterAll(async () => {
    if (businessId) {
      await prisma.business.deleteMany({ where: { id: businessId } });
    }
    await prisma.$disconnect();
  });

  it("allows only one provider initialization when two requests race for the PostgreSQL claim", async () => {
    const delegate = prisma.subscriptionPaymentIntent;
    const originalUpdateManyMethod = delegate.updateMany;
    const originalUpdateMany = originalUpdateManyMethod.bind(delegate);

    let claimArrivals = 0;
    let releaseClaimBarrier!: () => void;
    const bothRequestsAtClaim = new Promise<void>((resolve) => {
      releaseClaimBarrier = resolve;
    });

    delegate.updateMany = (async (args) => {
      if ("initializationClaimedAt" in args.data) {
        claimArrivals += 1;

        if (claimArrivals === 2) {
          releaseClaimBarrier();
        }

        await bothRequestsAtClaim;
      }

      return originalUpdateMany(args);
    }) as typeof originalUpdateManyMethod;

    let results: PromiseSettledResult<Awaited<ReturnType<typeof initializeSubscriptionPayment>>>[];

    try {
      const requests = [
        initializeSubscriptionPayment(businessId, intentId),
        initializeSubscriptionPayment(businessId, intentId),
      ].map((request) =>
        request.catch((error: unknown) => {
          // If one request fails before reaching the intercepted claim update,
          // release the other request instead of leaving the barrier blocked.
          releaseClaimBarrier();
          throw error;
        }),
      );
      results = await Promise.allSettled(requests);
    } finally {
      releaseClaimBarrier();
      delegate.updateMany = originalUpdateManyMethod;
    }

    expect(claimArrivals).toBe(2);
    expect(providerInitialize).toHaveBeenCalledTimes(1);

    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof initializeSubscriptionPayment>>> =>
        result.status === "fulfilled",
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );

    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    expect(fulfilled.length).toBeLessThanOrEqual(2);

    for (const result of rejected) {
      expect(String(result.reason?.message ?? result.reason)).toMatch(
        /already claimed or requires provider verification/u,
      );
    }

    const persisted = await prisma.subscriptionPaymentIntent.findUniqueOrThrow({
      where: { id: intentId },
    });

    expect(persisted.initializationClaimedAt).toBeInstanceOf(Date);
    expect(persisted.providerCheckoutReference).toBeTruthy();
    expect(persisted.providerCheckoutUrl).toBe("https://example.invalid/isolated-checkout");
    expect(persisted.status).toBe("PENDING");

    for (const result of fulfilled) {
      expect(result.value.providerCheckoutReference).toBe(
        persisted.providerCheckoutReference,
      );
    }
  }, 30000);
});
