import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  subscriptionPaymentIntent: {
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
}));

const auditMock = vi.hoisted(() => ({
  recordAuditEvent: vi.fn(),
}));

const providerMock = vi.hoisted(() => ({
  initializePayment: vi.fn(),
}));

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: prismaMock,
}));

vi.mock("../../src/lib/audit.js", () => auditMock);

vi.mock("../../src/modules/subscriptions/providers/payment-provider.registry.js", () => ({
  getSubscriptionPaymentProvider: vi.fn(() => providerMock),
}));

import { initializeSubscriptionPayment } from "../../src/modules/subscriptions/subscription-payment-initialization.service.js";
import { getSubscriptionPaymentProvider } from "../../src/modules/subscriptions/providers/payment-provider.registry.js";

describe("initializeSubscriptionPayment", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    prismaMock.subscriptionPaymentIntent.updateMany.mockResolvedValue({
      count: 1,
    });

    prismaMock.subscriptionPaymentIntent.findUnique.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000010",
      businessId: "business-1",
      plan: "MONTHLY",
      amount: 15000,
      currencyCode: "NGN",
      paymentReference: "LA-PAY-TEST-123",
      idempotencyKey: "idempotency-123",
      origin: "ONLINE",
      status: "CREATED",
      providerKey: "test-provider",
      paymentMethodKey: "card",
      providerCheckoutReference: null,
      business: {
        id: "business-1",
        name: "Test Laundry",
        email: "owner@example.com",
      },
    });

    providerMock.initializePayment.mockResolvedValue({
      providerKey: "test-provider",
      providerCheckoutReference: "checkout-123",
      checkoutUrl: "https://example.com/checkout/123",
      status: "PENDING",
    });

    prismaMock.subscriptionPaymentIntent.update.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000010",
      businessId: "business-1",
      plan: "MONTHLY",
      amount: 15000,
      currencyCode: "NGN",
      paymentReference: "LA-PAY-TEST-123",
      idempotencyKey: "idempotency-123",
      origin: "ONLINE",
      status: "PENDING",
      providerKey: "test-provider",
      paymentMethodKey: "card",
      providerCheckoutReference: "checkout-123",
      providerCheckoutUrl: "https://example.com/checkout/123",
    });
  });

  it("initializes an online payment and stores the checkout reference", async () => {
    const initialIntent = {
      id: "00000000-0000-4000-8000-000000000010",
      businessId: "business-1",
      plan: "MONTHLY",
      amount: 15000,
      currencyCode: "NGN",
      paymentReference: "LA-PAY-TEST-123",
      idempotencyKey: "idempotency-123",
      origin: "ONLINE",
      status: "CREATED",
      providerKey: "test-provider",
      paymentMethodKey: "card",
      providerCheckoutReference: null,
      business: {
        id: "business-1",
        name: "Test Laundry",
        email: "owner@example.com",
      },
    };
    const persistedIntent = {
      ...initialIntent,
      status: "PENDING",
      providerCheckoutReference: "checkout-123",
      providerCheckoutUrl: "https://example.com/checkout/123",
    };
    prismaMock.subscriptionPaymentIntent.findUnique
      .mockResolvedValueOnce(initialIntent)
      .mockResolvedValueOnce(persistedIntent);

    const result = await initializeSubscriptionPayment(
      "business-1",
      "00000000-0000-4000-8000-000000000010",
      "owner-1",
      "correlation-1",
    );

    expect(providerMock.initializePayment).toHaveBeenCalledWith({
      businessId: "business-1",
      paymentReference: "LA-PAY-TEST-123",
      plan: "MONTHLY",
      amount: 15000,
      currencyCode: "NGN",
      paymentMethodKey: "card",
      customerEmail: "owner@example.com",
      customerName: "Test Laundry",
      callbackUrl:
        "http://localhost:5173/subscriptions?payment_intent=00000000-0000-4000-8000-000000000010",
    });

    expect(prismaMock.subscriptionPaymentIntent.updateMany).toHaveBeenNthCalledWith(
      2,
      {
        where: {
          id: "00000000-0000-4000-8000-000000000010",
          businessId: "business-1",
          origin: "ONLINE",
          status: "CREATED",
          providerCheckoutReference: null,
          initializationClaimedAt: { not: null },
        },
        data: {
          providerCheckoutReference: "checkout-123",
          providerCheckoutUrl: "https://example.com/checkout/123",
          status: "PENDING",
        },
      },
    );

    expect(prismaMock.subscriptionPaymentIntent.update).not.toHaveBeenCalled();
    expect(auditMock.recordAuditEvent).toHaveBeenCalled();
    expect(result.status).toBe("PENDING");
  });

  it("preserves a successful status when verification completes before initialization returns", async () => {
    const initialIntent = {
      id: "00000000-0000-4000-8000-000000000010",
      businessId: "business-1",
      plan: "MONTHLY",
      amount: 15000,
      currencyCode: "NGN",
      paymentReference: "LA-PAY-TEST-123",
      idempotencyKey: "idempotency-123",
      origin: "ONLINE",
      status: "CREATED",
      providerKey: "test-provider",
      paymentMethodKey: "card",
      providerCheckoutReference: null,
      business: {
        id: "business-1",
        name: "Test Laundry",
        email: "owner@example.com",
      },
    };
    const verifiedIntent = {
      ...initialIntent,
      status: "SUCCESSFUL",
      providerCheckoutReference: "checkout-123",
      providerCheckoutUrl: "https://example.com/checkout/123",
    };

    prismaMock.subscriptionPaymentIntent.findUnique
      .mockResolvedValueOnce(initialIntent)
      .mockResolvedValueOnce(verifiedIntent)
      .mockResolvedValueOnce(verifiedIntent);

    let persistenceAttempts = 0;
    prismaMock.subscriptionPaymentIntent.updateMany.mockImplementation(
      async (args) => {
        if ("initializationClaimedAt" in args.data) {
          return { count: 1 };
        }

        persistenceAttempts += 1;
        return { count: persistenceAttempts === 1 ? 0 : 1 };
      },
    );

    const result = await initializeSubscriptionPayment(
      "business-1",
      "00000000-0000-4000-8000-000000000010",
    );

    expect(result.status).toBe("SUCCESSFUL");
    expect(result.providerCheckoutReference).toBe("checkout-123");
    expect(persistenceAttempts).toBe(2);

    const attachmentCall =
      prismaMock.subscriptionPaymentIntent.updateMany.mock.calls[2]?.[0];

    expect(attachmentCall).toBeDefined();
    expect(attachmentCall?.data).not.toHaveProperty("status");
    expect(attachmentCall?.data).toEqual({
      providerCheckoutReference: "checkout-123",
      providerCheckoutUrl: "https://example.com/checkout/123",
    });
    expect(prismaMock.subscriptionPaymentIntent.update).not.toHaveBeenCalled();
  });

  it("returns an existing pending checkout without creating another provider payment", async () => {
    prismaMock.subscriptionPaymentIntent.findUnique.mockResolvedValueOnce({
      id: "00000000-0000-4000-8000-000000000010",
      businessId: "business-1",
      plan: "MONTHLY",
      amount: 15000,
      currencyCode: "NGN",
      paymentReference: "LA-PAY-TEST-123",
      idempotencyKey: "idempotency-123",
      origin: "ONLINE",
      status: "PENDING",
      providerKey: "test-provider",
      paymentMethodKey: "card",
      providerCheckoutReference: "checkout-existing",
      business: {
        id: "business-1",
        name: "Test Laundry",
        email: "owner@example.com",
      },
    });

    const result = await initializeSubscriptionPayment(
      "business-1",
      "00000000-0000-4000-8000-000000000010",
    );

    expect(result.providerCheckoutReference).toBe("checkout-existing");
    expect(providerMock.initializePayment).not.toHaveBeenCalled();
    expect(prismaMock.subscriptionPaymentIntent.update).not.toHaveBeenCalled();
  });

  it("rejects an intent belonging to another business", async () => {
    prismaMock.subscriptionPaymentIntent.findUnique.mockResolvedValueOnce({
      id: "00000000-0000-4000-8000-000000000010",
      businessId: "business-2",
      origin: "ONLINE",
    });

    await expect(
      initializeSubscriptionPayment(
        "business-1",
        "00000000-0000-4000-8000-000000000010",
      ),
    ).rejects.toThrow(/another business/);

    expect(providerMock.initializePayment).not.toHaveBeenCalled();
  });

  it("rejects offline intents", async () => {
    prismaMock.subscriptionPaymentIntent.findUnique.mockResolvedValueOnce({
      id: "00000000-0000-4000-8000-000000000010",
      businessId: "business-1",
      origin: "OFFLINE",
    });

    await expect(
      initializeSubscriptionPayment(
        "business-1",
        "00000000-0000-4000-8000-000000000010",
      ),
    ).rejects.toThrow(/Offline subscription payment intents/);

    expect(providerMock.initializePayment).not.toHaveBeenCalled();
  });

  it("does not claim an intent when its provider is not configured", async () => {
    vi.mocked(getSubscriptionPaymentProvider).mockImplementationOnce(() => {
      throw new Error("Subscription payment provider is not configured");
    });

    await expect(
      initializeSubscriptionPayment(
        "business-1",
        "00000000-0000-4000-8000-000000000010",
      ),
    ).rejects.toThrow("Subscription payment provider is not configured");

    expect(prismaMock.subscriptionPaymentIntent.updateMany).not.toHaveBeenCalled();
    expect(providerMock.initializePayment).not.toHaveBeenCalled();
  });

  it("allows only one provider initialization across concurrent requests", async () => {
    let claimAttempts = 0;
    let reads = 0;

    const initialIntent = {
      id: "00000000-0000-4000-8000-000000000010",
      businessId: "business-1",
      plan: "MONTHLY",
      amount: 15000,
      currencyCode: "NGN",
      paymentReference: "LA-PAY-TEST-123",
      idempotencyKey: "idempotency-123",
      origin: "ONLINE",
      status: "CREATED",
      providerKey: "test-provider",
      paymentMethodKey: "card",
      providerCheckoutReference: null,
      business: {
        id: "business-1",
        name: "Test Laundry",
        email: "owner@example.com",
      },
    };
    const claimedIntent = {
      ...initialIntent,
      initializationClaimedAt: new Date(),
    };
    const persistedIntent = {
      ...initialIntent,
      status: "PENDING",
      providerCheckoutReference: "checkout-123",
      providerCheckoutUrl: "https://example.com/checkout/123",
    };

    prismaMock.subscriptionPaymentIntent.findUnique.mockImplementation(async () => {
      reads += 1;
      if (reads <= 2) return initialIntent;
      if (reads === 3) return claimedIntent;
      return persistedIntent;
    });

    prismaMock.subscriptionPaymentIntent.updateMany.mockImplementation(
      async (args) => {
        if ("initializationClaimedAt" in args.data) {
          claimAttempts += 1;
          return { count: claimAttempts === 1 ? 1 : 0 };
        }

        return { count: 1 };
      },
    );

    const results = await Promise.allSettled([
      initializeSubscriptionPayment(
        "business-1",
        "00000000-0000-4000-8000-000000000010",
      ),
      initializeSubscriptionPayment(
        "business-1",
        "00000000-0000-4000-8000-000000000010",
      ),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(providerMock.initializePayment).toHaveBeenCalledTimes(1);
    expect(claimAttempts).toBe(2);
  });

  it("does not retry provider initialization after an ambiguous provider failure", async () => {
    providerMock.initializePayment.mockRejectedValueOnce(
      new Error("Provider connection closed before response"),
    );

    await expect(
      initializeSubscriptionPayment(
        "business-1",
        "00000000-0000-4000-8000-000000000010",
      ),
    ).rejects.toThrow("Provider connection closed before response");

    prismaMock.subscriptionPaymentIntent.updateMany.mockResolvedValueOnce({
      count: 0,
    });

    await expect(
      initializeSubscriptionPayment(
        "business-1",
        "00000000-0000-4000-8000-000000000010",
      ),
    ).rejects.toThrow(/already claimed or requires provider verification/);

    expect(providerMock.initializePayment).toHaveBeenCalledTimes(1);
  });

  it("rejects a provider response with the wrong provider identity", async () => {
    providerMock.initializePayment.mockResolvedValueOnce({
      providerKey: "different-provider",
      providerCheckoutReference: "checkout-123",
      status: "PENDING",
    });

    await expect(
      initializeSubscriptionPayment(
        "business-1",
        "00000000-0000-4000-8000-000000000010",
      ),
    ).rejects.toThrow(/unexpected provider identity/);

    expect(prismaMock.subscriptionPaymentIntent.update).not.toHaveBeenCalled();
  });
});
