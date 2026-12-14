import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/lib/prisma.js";
import { hasPermission } from "../../src/modules/permissions/permissions.service.js";
import { globalSearch } from "../../src/modules/search/search.service.js";
import { globalSearchQuerySchema } from "../../src/modules/search/search.validation.js";

vi.mock("../../src/lib/prisma.js", () => ({
  prisma: {
    customer: {
      findMany: vi.fn(),
    },
    branchResourceShare: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    order: {
      findMany: vi.fn(),
    },
    invoice: {
      findMany: vi.fn(),
    },
    payment: { findMany: vi.fn() },
    branch: { findMany: vi.fn() },
    service: { findMany: vi.fn() },
    inventoryItem: { findMany: vi.fn() },
    inventoryMovement: { findMany: vi.fn() },
  },
}));

vi.mock("../../src/modules/permissions/permissions.service.js", () => ({
  hasPermission: vi.fn(),
}));

const customerFindMany = vi.mocked(prisma.customer.findMany);
const orderFindMany = vi.mocked(prisma.order.findMany);
const invoiceFindMany = vi.mocked(prisma.invoice.findMany);
const paymentFindMany = vi.mocked(prisma.payment.findMany);
const branchFindMany = vi.mocked(prisma.branch.findMany);
const serviceFindMany = vi.mocked(prisma.service.findMany);
const inventoryItemFindMany = vi.mocked(prisma.inventoryItem.findMany);
const inventoryMovementFindMany = vi.mocked(prisma.inventoryMovement.findMany);
const permissionCheck = vi.mocked(hasPermission);

const BUSINESS_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const USER_A = "33333333-3333-4333-8333-333333333333";

describe("globalSearch", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    permissionCheck.mockResolvedValue(true);

    customerFindMany.mockResolvedValue([]);
    orderFindMany.mockResolvedValue([]);
    invoiceFindMany.mockResolvedValue([]);
    paymentFindMany.mockResolvedValue([]);
    branchFindMany.mockResolvedValue([]);
    serviceFindMany.mockResolvedValue([]);
    inventoryItemFindMany.mockResolvedValue([]);
    inventoryMovementFindMany.mockResolvedValue([]);
  });

  it("returns payment matches within the active branch and customer visibility scope", async () => {
    paymentFindMany.mockResolvedValue([
      {
        id: "payment-1",
        amount: 12500,
        method: "TRANSFER",
        status: "POSTED",
        type: "PAYMENT",
        reference: "BANK-REF-42",
        invoice: {
          invoiceNumber: "00042",
          customerName: "Ada Laundry",
        },
      },
    ] as never);

    const results = await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      { q: "BANK-REF-42", limit: 10 },
    );

    expect(paymentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: BUSINESS_A,
          branchId: BRANCH_A,
          invoice: expect.objectContaining({
            is: expect.objectContaining({
              branchId: BRANCH_A,
            }),
          }),
          OR: expect.arrayContaining([
            expect.objectContaining({
              reference: { contains: "BANK-REF-42", mode: "insensitive" },
            }),
          ]),
        }),
      }),
    );
    expect(results).toContainEqual({
      type: "PAYMENT",
      id: "payment-1",
      title: "Payment · BANK-REF-42",
      subtitle: "Ada Laundry · Invoice #00042 · POSTED",
      href: "/payments?paymentId=payment-1",
    });
  });

  it("returns customer, matching order, and matching invoice results together", async () => {
    customerFindMany.mockResolvedValue([
      {
        id: "customer-1",
        name: "John Doe",
        phone: "08012345678",
      },
    ] as never);

    orderFindMany.mockResolvedValue([
      {
        id: "order-1",
        customerId: "customer-1",
        orderNumber: "00001",
        status: "RECEIVED",
        customer: {
          name: "John Doe",
        },
      },
    ] as never);

    invoiceFindMany.mockResolvedValue([
      {
        id: "invoice-1",
        invoiceNumber: "INV-00001",
        status: "ISSUED",
        customerName: "John Doe",
      },
    ] as never);

    const results = await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      {
        q: "John",
        limit: 10,
      },
    );

    expect(results).toEqual([
      {
        type: "CUSTOMER",
        id: "customer-1",
        title: "John Doe",
        subtitle: "08012345678",
        href: "/orders?customerId=customer-1&openAccount=1",
      },
      {
        type: "ORDER",
        id: "order-1",
        title: "Order #00001",
        subtitle: "John Doe · Drop-off / Received Order",
        href: "/orders?orderId=order-1",
      },
      {
        type: "INVOICE",
        id: "invoice-1",
        title: "Invoice #INV-00001",
        subtitle: "John Doe · ISSUED",
        href: "/invoices?invoiceId=invoice-1",
      },
    ]);

    expect(permissionCheck).toHaveBeenCalledTimes(7);
  });

  it("returns the customer account and matching order for customer email searches", async () => {
    customerFindMany.mockResolvedValue([
      {
        id: "customer-2",
        name: "Aaron Daniel",
        phone: "08059489393",
        email: "aaron@example.com",
        orders: [
          {
            id: "latest-order",
            orderNumber: "00005",
            status: "RECEIVED",
          },
        ],
      },
    ] as never);

    orderFindMany.mockResolvedValue([
      {
        id: "latest-order",
        customerId: "customer-2",
        orderNumber: "00005",
        status: "RECEIVED",
        customer: { name: "Aaron Daniel" },
      },
    ] as never);

    const results = await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      { q: "aaron@example.com", limit: 10 },
    );

    expect(customerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([
                expect.objectContaining({ ownerBranchId: expect.anything() }),
              ]),
            }),
          ]),
          OR: expect.arrayContaining([
            expect.objectContaining({
              email: expect.objectContaining({
                contains: "aaron@example.com",
                mode: "insensitive",
              }),
            }),
          ]),
        }),
        select: expect.objectContaining({ email: true }),
      }),
    );
    expect(results).toEqual([
      {
        type: "CUSTOMER",
        id: "customer-2",
        title: "Aaron Daniel",
        subtitle: "08059489393 · aaron@example.com",
        href: "/orders?customerId=customer-2&openAccount=1",
      },
      {
        type: "ORDER",
        id: "latest-order",
        title: "Order #00005",
        subtitle: "Aaron Daniel · Drop-off / Received Order",
        href: "/orders?orderId=latest-order",
      },
    ]);
    expect(orderFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              customer: expect.objectContaining({
                is: expect.objectContaining({
                  businessId: expect.any(String),
                }),
              }),
            }),
          ]),
          OR: expect.arrayContaining([
            expect.objectContaining({
              customer: expect.objectContaining({
                email: expect.objectContaining({
                  contains: "aaron@example.com",
                  mode: "insensitive",
                }),
              }),
            }),
          ]),
        }),
      }),
    );
  });

  it("returns related orders, invoices and payments for normalized customer phone searches", async () => {
    permissionCheck.mockImplementation(
      async (_userId, _businessId, _role, permissionCode) =>
        ["orders.view", "invoices.view", "payments.view"].includes(permissionCode),
    );

    orderFindMany.mockImplementation((async (args: Parameters<typeof prisma.order.findMany>[0]) =>
      JSON.stringify(args?.where?.OR ?? []).includes("08012345678")
        ? [{
            id: "order-phone",
            customerId: "customer-phone",
            orderNumber: "00042",
            status: "RECEIVED",
            customer: { name: "Ada Laundry", email: null, phone: "08012345678" },
          }] as never
        : []
    ) as never);
    invoiceFindMany.mockImplementation((async (args: Parameters<typeof prisma.invoice.findMany>[0]) =>
      JSON.stringify(args?.where?.OR ?? []).includes("08012345678")
        ? [{
            id: "invoice-phone",
            invoiceNumber: "INV-00042",
            status: "ISSUED",
            customerName: "Ada Laundry",
            order: {
              orderNumber: "00042",
              customer: { name: "Ada Laundry", email: null, phone: "08012345678" },
            },
          }] as never
        : []
    ) as never);
    paymentFindMany.mockImplementation((async (args: Parameters<typeof prisma.payment.findMany>[0]) =>
      JSON.stringify(args?.where?.OR ?? []).includes("08012345678")
        ? [{
            id: "payment-phone",
            amount: 12500,
            method: "TRANSFER",
            status: "POSTED",
            type: "PAYMENT",
            reference: "BANK-42",
            note: null,
            invoice: {
              invoiceNumber: "INV-00042",
              customerName: "Ada Laundry",
              order: {
                orderNumber: "00042",
                customer: { name: "Ada Laundry", email: null, phone: "08012345678" },
              },
            },
          }] as never
        : []
    ) as never);

    const results = await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      { q: "080 123 45678", limit: 10 },
    );

    expect(customerFindMany).not.toHaveBeenCalled();
    expect(orderFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          expect.objectContaining({
            customer: expect.objectContaining({ phone: { contains: "08012345678" } }),
          }),
        ]),
      }),
    }));
    expect(invoiceFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          expect.objectContaining({
            order: expect.objectContaining({
              customer: expect.objectContaining({ phone: { contains: "08012345678" } }),
            }),
          }),
        ]),
      }),
    }));
    expect(paymentFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          expect.objectContaining({
            invoice: expect.objectContaining({
              is: expect.objectContaining({
                order: expect.objectContaining({
                  is: expect.objectContaining({
                    customer: expect.objectContaining({
                      is: { phone: { contains: "08012345678" } },
                    }),
                  }),
                }),
              }),
            }),
          }),
        ]),
      }),
    }));
    expect(results.map((result) => result.type)).toEqual(["ORDER", "INVOICE", "PAYMENT"]);
    expect(JSON.stringify(results)).not.toContain("08012345678");
  });

  it("keeps invoice and payment candidates matched through order numbers", async () => {
    permissionCheck.mockImplementation(
      async (_userId, _businessId, _role, permissionCode) =>
        ["invoices.view", "payments.view"].includes(permissionCode),
    );

    invoiceFindMany.mockImplementation((async (args: Parameters<typeof prisma.invoice.findMany>[0]) =>
      JSON.stringify(args?.where?.OR ?? []).includes("orderNumber")
        ? [{
            id: "invoice-order-ref",
            invoiceNumber: "INV-99999",
            status: "ISSUED",
            customerName: "Ada Laundry",
            order: {
              orderNumber: "00042",
              customer: { name: "Ada Laundry", email: null, phone: null },
            },
          }] as never
        : []
    ) as never);
    paymentFindMany.mockImplementation((async (args: Parameters<typeof prisma.payment.findMany>[0]) =>
      JSON.stringify(args?.where?.OR ?? []).includes("orderNumber")
        ? [{
            id: "payment-order-ref",
            amount: 12500,
            method: "TRANSFER",
            status: "POSTED",
            type: "PAYMENT",
            reference: "BANK-99",
            note: "manual note for order 00042",
            invoice: {
              invoiceNumber: "INV-99999",
              customerName: "Ada Laundry",
              order: {
                orderNumber: "00042",
                customer: { name: "Ada Laundry", email: null, phone: null },
              },
            },
          }] as never
        : []
    ) as never);

    const results = await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      { q: "00042", limit: 10 },
    );

    expect(results.map((result) => result.type)).toEqual(["INVOICE", "PAYMENT"]);
  });

  it("only returns categories the user can view", async () => {
    permissionCheck.mockImplementation(
      async (_userId, _businessId, _role, permissionCode) =>
        permissionCode === "customers.view" || permissionCode === "orders.view",
    );

    customerFindMany.mockResolvedValue([
      {
        id: "customer-1",
        name: "John Doe",
        phone: "08012345678",
      },
    ] as never);

    orderFindMany.mockResolvedValue([
      {
        id: "order-1",
        customerId: "customer-1",
        orderNumber: "00001",
        status: "RECEIVED",
        customer: {
          name: "John Doe",
        },
      },
    ] as never);

    const results = await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      {
        q: "John",
        limit: 10,
      },
    );

    expect(results.map((result) => result.type)).toEqual(["CUSTOMER", "ORDER"]);

    expect(invoiceFindMany).not.toHaveBeenCalled();
    expect(paymentFindMany).not.toHaveBeenCalled();
    expect(branchFindMany).not.toHaveBeenCalled();
    expect(serviceFindMany).not.toHaveBeenCalled();
    expect(inventoryItemFindMany).not.toHaveBeenCalled();
    expect(inventoryMovementFindMany).not.toHaveBeenCalled();
  });

  it("returns no results when the user cannot view any searchable module", async () => {
    permissionCheck.mockResolvedValue(false);

    const results = await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      {
        q: "John",
        limit: 10,
      },
    );

    expect(results).toEqual([]);
    expect(customerFindMany).not.toHaveBeenCalled();
    expect(orderFindMany).not.toHaveBeenCalled();
    expect(invoiceFindMany).not.toHaveBeenCalled();
    expect(paymentFindMany).not.toHaveBeenCalled();
    expect(branchFindMany).not.toHaveBeenCalled();
    expect(serviceFindMany).not.toHaveBeenCalled();
    expect(inventoryItemFindMany).not.toHaveBeenCalled();
    expect(inventoryMovementFindMany).not.toHaveBeenCalled();
  });

  it("searches orders and invoices within the authenticated business and branch", async () => {
    await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      {
        q: "00001",
        limit: 10,
      },
    );

    expect(orderFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: BUSINESS_A,
          branchId: BRANCH_A,
        }),
      }),
    );

    expect(invoiceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: BUSINESS_A,
          branchId: BRANCH_A,
        }),
      }),
    );

    expect(customerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: BUSINESS_A,
        }),
      }),
    );
  });

  it("uses the requested result limit", async () => {
    await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      {
        q: "John",
        limit: 5,
      },
    );

    expect(customerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 5,
      }),
    );

    expect(orderFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 5,
      }),
    );

    expect(invoiceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 5,
      }),
    );
  });

  it("trims the search query before querying", async () => {
    await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      {
        q: "  John  ",
        limit: 10,
      },
    );

    expect(customerFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            expect.objectContaining({
              name: expect.objectContaining({
                contains: "John",
              }),
            }),
          ]),
        }),
      }),
    );
    expect(orderFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          { customer: { email: { contains: "John", mode: "insensitive" } } },
        ]),
      }),
    }));
  });

  it("normalizes punctuation and case for partial reference searches", async () => {
    invoiceFindMany.mockResolvedValue([
      { id: "valid-ref", invoiceNumber: "INV-00001", status: "ISSUED", customerName: "Other", order: { orderNumber: "00001" } },
      { id: "wrong-order", invoiceNumber: "00001-INV", status: "ISSUED", customerName: "Other", order: { orderNumber: "00002" } },
      { id: "non-contiguous", invoiceNumber: "INV-OTHER-00001", status: "ISSUED", customerName: "Other", order: { orderNumber: "00003" } },
    ] as never);
    await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, {
      q: "  inv 00001  ",
      limit: 10,
    });

    const invoiceSearchCall = invoiceFindMany.mock.calls.find(([args]) => {
      const where = args?.where as unknown as { OR?: Array<Record<string, { contains?: string }>> };
      return where.OR?.some((clause) => Boolean(clause.invoiceNumber?.contains));
    });
    const invoiceWhere = invoiceSearchCall?.[0]?.where as unknown as {
      businessId: string;
      branchId: string;
      OR: unknown[];
    };
    expect(invoiceWhere.businessId).toBe(BUSINESS_A);
    expect(invoiceWhere.branchId).toBe(BRANCH_A);
    expect(invoiceWhere.OR).toEqual(expect.arrayContaining([
      { invoiceNumber: { contains: "inv-00001", mode: "insensitive" } },
      { invoiceNumber: { contains: "inv00001", mode: "insensitive" } },
    ]));
    const results = await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, { q: "inv 00001", limit: 10 });
    expect(results.map((result) => result.id)).toContain("valid-ref");
    expect(results.map((result) => result.id)).not.toContain("wrong-order");
    expect(results.map((result) => result.id)).not.toContain("non-contiguous");
  });

  it("supports exact and partial order references", async () => {
    await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, { q: "00001", limit: 10 });
    const exactQueryCall = orderFindMany.mock.calls.find(([args]) => {
      const where = args?.where as unknown as { OR?: Array<Record<string, { contains?: string }>> };
      return where.OR?.some((clause) => Boolean(clause.orderNumber?.contains));
    });
    const exactQueryWhere = exactQueryCall?.[0]?.where as unknown as { OR: unknown[] };
    expect(exactQueryWhere.OR).toEqual(expect.arrayContaining([
      { orderNumber: { contains: "00001", mode: "insensitive" } },
    ]));

    vi.clearAllMocks();
    permissionCheck.mockResolvedValue(true);
    orderFindMany.mockResolvedValue([]);
    await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, { q: "001", limit: 10 });
    const partialQueryCall = orderFindMany.mock.calls.find(([args]) => {
      const where = args?.where as unknown as { OR?: Array<Record<string, { contains?: string }>> };
      return where.OR?.some((clause) => Boolean(clause.orderNumber?.contains));
    });
    const partialQueryWhere = partialQueryCall?.[0]?.where as unknown as { OR: unknown[] };
    expect(partialQueryWhere.OR).toEqual(expect.arrayContaining([
      { orderNumber: { contains: "001", mode: "insensitive" } },
    ]));
  });

  it("ranks an exact invoice reference first and caps the combined result set", async () => {
    invoiceFindMany.mockResolvedValue([
      { id: "invoice-partial", invoiceNumber: "X-INV-00001", status: "ISSUED", customerName: "Jane", order: { orderNumber: "00002" } },
      { id: "invoice-exact", invoiceNumber: "INV-00001", status: "ISSUED", customerName: "John", order: { orderNumber: "00001" } },
    ] as never);
    customerFindMany.mockResolvedValue([
      { id: "customer-1", name: "Invoice Desk", phone: "08000000000", email: null },
    ] as never);

    const results = await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, {
      q: "inv-00001",
      limit: 1,
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.id).toBe("invoice-exact");
    expect(invoiceFindMany).toHaveBeenCalledWith(expect.objectContaining({ take: 1 }));
  });

  it("supports exact invoice identifiers and rejects empty, overlong, or invalid limits", () => {
    expect(globalSearchQuerySchema.parse({ q: "  INV-00001  " })).toEqual({ q: "INV-00001", limit: 10 });
    expect(globalSearchQuerySchema.safeParse({ q: "  " }).success).toBe(false);
    expect(globalSearchQuerySchema.safeParse({ q: "x".repeat(121) }).success).toBe(false);
    expect(globalSearchQuerySchema.safeParse({ q: "invoice", limit: 21 }).success).toBe(false);
  });

  it("returns no records for punctuation-only malformed search input", async () => {
    const results = await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, { q: "--- ...", limit: 10 });
    expect(results).toEqual([]);
    expect(customerFindMany).not.toHaveBeenCalled();
  });

  it("searches normalized phone digits and customer identity without exposing email", async () => {
    await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, {
      q: "+234 (801) 234-5678",
      limit: 10,
    });

    const customerWhere = vi.mocked(customerFindMany).mock.calls[0]?.[0]?.where as unknown as {
      businessId: string;
      OR: unknown[];
    };
    expect(customerWhere.businessId).toBe(BUSINESS_A);
    expect(customerWhere.OR).toContainEqual({ phone: { contains: "2348012345678" } });
    expect(customerWhere.OR).toContainEqual({ phone: { contains: "+2348012345678" } });
    expect(customerFindMany).toHaveBeenCalledWith(expect.objectContaining({
      select: { id: true, name: true, phone: true, email: true },
    }));
  });

  it("ranks exact references ahead of weaker partial matches", async () => {
    orderFindMany.mockResolvedValue([
      { id: "order-partial", orderNumber: "X00001", status: "RECEIVED", customer: { name: "Jane" } },
      { id: "order-exact", orderNumber: "00001", status: "RECEIVED", customer: { name: "John" } },
    ] as never);

    const results = await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, {
      q: "00001",
      limit: 10,
    });

    expect(results[0]?.id).toBe("order-exact");
  });

  it("keeps an older exact order reference when recent descriptive rows fill the candidate limit", async () => {
    const allRecentMatches = Array.from({ length: 11 }, (_, index) => ({
      id: `recent-${index}`,
      orderNumber: `RECENT-${index}`,
      status: "RECEIVED",
      customer: { name: "Reference Desk 00042" },
    }));
    const recentMatches = allRecentMatches.slice(0, 10);
    const olderExactMatch = {
      id: "older-exact",
      orderNumber: "00042",
      status: "RECEIVED",
      customer: { name: "Archive Customer" },
    };
    orderFindMany
      .mockResolvedValueOnce(recentMatches as never)
      .mockResolvedValueOnce([olderExactMatch] as never);

    const results = await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, {
      q: "00042",
      limit: 10,
    });

    expect(results[0]?.id).toBe("older-exact");
    expect(allRecentMatches).toHaveLength(11);
    expect(results).toHaveLength(10);
    expect(results.map((result) => result.id)).toContain("recent-0");
    expect(results.filter((result) => result.id === "older-exact")).toHaveLength(1);
    const exactCall = orderFindMany.mock.calls.find(([args]) => {
      const where = args?.where as unknown as { OR?: Array<Record<string, { equals?: string }>> };
      return where.OR?.some((clause) => Boolean(clause.orderNumber?.equals));
    });
    expect(exactCall?.[0]).toEqual(expect.objectContaining({
      where: expect.objectContaining({ businessId: BUSINESS_A, branchId: BRANCH_A }),
      take: 10,
    }));
  });

  it("retrieves bounded exact references for orders, invoices, payments, and inventory movements", async () => {
    orderFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{
      id: "exact-order", orderNumber: "TRX100", status: "RECEIVED", customer: { name: "Order Customer" },
    }] as never);
    invoiceFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{
      id: "exact-invoice", invoiceNumber: "TRX-100", status: "ISSUED", customerName: "Invoice Customer", order: { orderNumber: "100" },
    }] as never);
    paymentFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{
      id: "exact-payment", reference: "TRX_100", type: "PAYMENT", status: "POSTED",
    }] as never);
    inventoryMovementFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{
      id: "exact-movement", reference: "TRX/100", type: "RECEIPT", inventoryItem: { name: "Detergent" },
    }] as never);

    const results = await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, {
      q: "trX.100",
      limit: 10,
    });

    expect(results.map((result) => result.id)).toEqual([
      "exact-order", "exact-invoice", "exact-payment", "exact-movement",
    ]);
    for (const model of [orderFindMany, invoiceFindMany, paymentFindMany, inventoryMovementFindMany]) {
      const exactCall = model.mock.calls.find(([args]) => {
        const where = args?.where as unknown as { OR?: Array<Record<string, { equals?: string }>> };
        return where.OR?.some((clause) => Object.values(clause).some((condition) => Boolean(condition.equals)));
      });
      expect(exactCall?.[0]).toEqual(expect.objectContaining({
        where: expect.objectContaining({ businessId: BUSINESS_A, branchId: BRANCH_A }),
        take: 10,
      }));
    }
  });

  it("keeps exact variant lookup bounded for references with many parts", async () => {
    orderFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{
      id: "long-exact-order", orderNumber: "A-B-C-D-E", status: "RECEIVED", customer: { name: "Archive" },
    }] as never);
    const results = await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, {
      q: "a.b.c.d.e",
      limit: 5,
    });

    expect(results[0]?.id).toBe("long-exact-order");
    const exactCall = orderFindMany.mock.calls.find(([args]) => {
      const where = args?.where as unknown as { OR?: Array<Record<string, { equals?: string }>> };
      return where.OR?.some((clause) => Boolean(clause.orderNumber?.equals));
    });
    const exactWhere = exactCall?.[0]?.where as unknown as { OR?: unknown[] };
    expect(exactWhere.OR?.length).toBeLessThanOrEqual(6);
    expect(exactCall?.[0]).toEqual(expect.objectContaining({ take: 5 }));
  });

  it("includes authorized operational references with strict tenant and branch filters", async () => {
    paymentFindMany.mockResolvedValue([
      { id: "payment-1", reference: "PAY-123", type: "PAYMENT", status: "POSTED", invoice: { invoiceNumber: "00001" } },
      { id: "refund-1", reference: "REF-123", type: "REFUND", status: "POSTED", invoice: { invoiceNumber: "00001" } },
    ] as never);
    branchFindMany.mockResolvedValue([{ id: BRANCH_A, name: "Branch 123", isActive: true }] as never);
    serviceFindMany.mockResolvedValue([{ id: "service-1", name: "Service 123", isActive: true }] as never);
    inventoryItemFindMany.mockResolvedValue([{ id: "item-1", name: "Item 123", unit: "LITRE" }] as never);
    inventoryMovementFindMany.mockResolvedValue([
      { id: "movement-1", reference: "MOV-123", type: "RECEIPT", inventoryItem: { name: "Detergent" } },
    ] as never);

    const results = await globalSearch(USER_A, "STAFF", BUSINESS_A, BRANCH_A, {
      q: "123",
      limit: 20,
    });

    expect(results.map((result) => result.type)).toContain("PAYMENT");
    expect(results.map((result) => result.type)).toContain("REFUND");
    expect(results.map((result) => result.type)).toContain("BRANCH");
    expect(results.map((result) => result.type)).toContain("SERVICE");
    expect(results.map((result) => result.type)).toContain("INVENTORY");
    expect(results.map((result) => result.type)).toContain("INVENTORY_MOVEMENT");
    expect(paymentFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: BUSINESS_A, branchId: BRANCH_A }),
    }));
    expect(branchFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: BUSINESS_A, userBranches: { some: { userId: USER_A } } }),
    }));
    expect(inventoryItemFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ businessId: BUSINESS_A, stocks: { some: { businessId: BUSINESS_A, branchId: BRANCH_A } } }),
    }));
  });
});


describe("globalSearch customer fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    permissionCheck.mockResolvedValue(true);
    customerFindMany.mockResolvedValue([
      { id: "customer-without-orders", name: "Grace", phone: "08011111111", email: null },
    ] as never);
    orderFindMany.mockResolvedValue([]);
    invoiceFindMany.mockResolvedValue([]);
  });

  it("keeps a customer shortcut when the search has no matching existing orders", async () => {
    const results = await globalSearch(
      USER_A,
      "STAFF",
      BUSINESS_A,
      BRANCH_A,
      { q: "Grace", limit: 10 },
    );

    expect(results).toEqual([
      {
        type: "CUSTOMER",
        id: "customer-without-orders",
        title: "Grace",
        subtitle: "08011111111",
        href: "/orders?customerId=customer-without-orders&openAccount=1",
      },
    ]);
  });
});
