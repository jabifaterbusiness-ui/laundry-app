import { prisma } from "../../lib/prisma.js";
import { getBranchResourceScope } from "../branches/branch-resource-scope.service.js";

export interface ReportsScope {
  businessId: string;
  branchId: string;
  userId: string;
}

export interface ReportsDateRange {
  from?: Date;
  to?: Date;
}

function buildDateWhere(
  range: ReportsDateRange,
  field = "createdAt",
) {
  return {
    ...(range.from || range.to
      ? {
          [field]: {
            ...(range.from ? { gte: range.from } : {}),
            ...(range.to ? { lte: range.to } : {}),
          },
        }
      : {}),
  };
}

function buildPaymentEndWhere(range: ReportsDateRange) {
  return range.to
    ? { createdAt: { lte: range.to } }
    : {};
}

const MONTHS: [
  string, string, string, string, string, string,
  string, string, string, string, string, string,
] = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export async function getDashboardReport(
  scope: ReportsScope,
  range: ReportsDateRange,
) {
  const dateWhere = buildDateWhere(range);
  const pickupDateWhere = buildDateWhere(range, "pickedUpAt");
  const [customerScope, inventoryScope] = await Promise.all([
    getBranchResourceScope({
      businessId: scope.businessId,
      branchId: scope.branchId,
      userId: scope.userId,
      resourceType: "CUSTOMERS",
    }),
    getBranchResourceScope({
      businessId: scope.businessId,
      branchId: scope.branchId,
      userId: scope.userId,
      resourceType: "INVENTORY",
    }),
  ]);
  const inventoryItemVisibility = {
    OR: [
      { ownerBranchId: null },
      { ownerBranchId: { in: inventoryScope.ownerBranchIds } },
      { id: { in: inventoryScope.resourceIds } },
    ],
  };

  const [
    ordersTotal,
    ordersCompleted,
    ordersCancelled,
    ordersValue,
    invoices,
    customersActive,
    inventoryItems,
    inventoryMovements,
    garments,
  ] = await Promise.all([
    prisma.order.count({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        ...dateWhere,
      },
    }),
    prisma.order.count({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: { in: ["PICKED_UP", "COMPLETED"] },
        ...dateWhere,
      },
    }),
    prisma.order.count({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: "CANCELLED",
        ...dateWhere,
      },
    }),
    prisma.order.aggregate({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        ...dateWhere,
      },
      _sum: { orderTotal: true },
    }),

    prisma.invoice.findMany({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: "ISSUED",
        ...dateWhere,
      },
      select: {
        id: true,
        invoiceNumber: true,
        totalAmount: true,
        createdAt: true,
        status: true,
        orderId: true,
      },
      orderBy: {
        createdAt: "desc",
      },
    }),

    prisma.customer.count({
      where: {
        businessId: scope.businessId,
        isActive: true,
        OR: [
          { ownerBranchId: { in: customerScope.ownerBranchIds } },
          { id: { in: customerScope.resourceIds } },
        ],
      },
    }),

    prisma.inventoryStock.count({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        inventoryItem: { is: inventoryItemVisibility },
      },
    }),

    prisma.inventoryMovement.count({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        inventoryItem: { is: inventoryItemVisibility },
        ...dateWhere,
      },
    }),

    prisma.garment.findMany({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        OR: [
          {
            ...dateWhere,
          },
          {
            status: "PICKED_UP",
            ...pickupDateWhere,
          },
        ],
      },
      select: {
        id: true,
        status: true,
        orderId: true,
        pickedUpAt: true,
        createdAt: true,
      },
    }),
  ]);

  const invoiceIds = invoices.map((invoice) => invoice.id);

  const [invoicePayments, periodPayments, accountCredits, expenses] = await Promise.all([
    invoiceIds.length
      ? prisma.payment.findMany({
          where: {
            businessId: scope.businessId,
            branchId: scope.branchId,
            invoiceId: { in: invoiceIds },
            status: "POSTED",
            ...buildPaymentEndWhere(range),
          },
          select: { invoiceId: true, amount: true, type: true },
        })
      : Promise.resolve([]),
    prisma.payment.findMany({
      where: { businessId: scope.businessId, branchId: scope.branchId, status: "POSTED", ...dateWhere },
      select: { amount: true, type: true, method: true },
    }),
    prisma.customerAccountTransaction.findMany({
      where: { businessId: scope.businessId, branchId: scope.branchId, type: "CREDIT", ...dateWhere },
      select: { amount: true },
    }),
    prisma.expense.findMany({
      where: {
        businessId: scope.businessId,
        branchId: scope.branchId,
        status: "APPROVED",
        recognizedAt: { not: null, ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) },
      },
      select: { id: true, description: true, category: true, incurredAt: true, amount: true, reference: true, note: true },
      orderBy: { recognizedAt: "desc" },
    }),
  ]);

  const netPaidByInvoice = new Map<string, number>();

  for (const payment of invoicePayments) {
    const current = netPaidByInvoice.get(payment.invoiceId) ?? 0;

    netPaidByInvoice.set(
      payment.invoiceId,
      current + (payment.type === "REFUND" ? -payment.amount : payment.amount),
    );
  }

  const invoiceRows = invoices.map((invoice) => {
    const collected = Math.max(
      0,
      Math.min(
        invoice.totalAmount,
        netPaidByInvoice.get(invoice.id) ?? 0,
      ),
    );

    return {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      amount: invoice.totalAmount,
      collected,
      outstanding: Math.max(0, invoice.totalAmount - collected),
      date: invoice.createdAt,
      status: invoice.status,
    };
  });

  const collected = invoiceRows.reduce(
    (sum, row) => sum + row.collected,
    0,
  );

  const customerAccountCredits = accountCredits.reduce((sum, credit) => sum + credit.amount, 0);
  const customerAccountApplied = periodPayments.reduce(
    (sum, payment) => sum + (payment.type === "PAYMENT" && payment.method === "PAY_FROM_ACCOUNT" ? payment.amount : 0),
    0,
  );
  const grossReceived = periodPayments.reduce(
    (sum, payment) =>
      sum + (payment.type === "PAYMENT" && payment.method !== "PAY_FROM_ACCOUNT" ? payment.amount : 0),
    customerAccountCredits,
  );
  const refundAmount = periodPayments.reduce(
    (sum, payment) => sum + (payment.type === "REFUND" ? payment.amount : 0),
    0,
  );
  const byMethod = { CASH: 0, POS: 0, TRANSFER: 0, PAY_FROM_ACCOUNT: 0 };
  for (const payment of periodPayments) {
    if (payment.type === "PAYMENT" && payment.method !== "PAY_FROM_ACCOUNT") {
      byMethod[payment.method] += payment.amount;
    }
  }
  const recognizedExpenseTotal = expenses.reduce((sum, expense) => sum + expense.amount, 0);

  const invoiced = invoiceRows.reduce(
    (sum, row) => sum + row.amount,
    0,
  );

  const outstanding = invoiceRows.reduce(
    (sum, row) => sum + row.outstanding,
    0,
  );

  const pickupGarments = garments.filter(
    (garment) =>
      garment.status === "PICKED_UP" &&
      garment.pickedUpAt !== null &&
      (!range.from || garment.pickedUpAt >= range.from) &&
      (!range.to || garment.pickedUpAt <= range.to),
  );

  const unpickedGarments = garments.filter(
    (garment) =>
      garment.status !== "PICKED_UP" &&
      (!range.from || garment.createdAt >= range.from) &&
      (!range.to || garment.createdAt <= range.to),
  );

  const totalGarments = garments.filter(
    (garment) =>
      (!range.from || garment.createdAt >= range.from) &&
      (!range.to || garment.createdAt <= range.to),
  ).length;



  const outstandingByYearMonth: Record<
    string,
    Record<
      string,
      {
        invoiceCount: number;
        outstandingAmount: number;
        invoices: Array<{
          invoiceId: string;
          invoiceNumber: string;
          amount: number;
          outstanding: number;
          date: Date;
        }>;
      }
    >
  > = {};

  for (const row of invoiceRows.filter((item) => item.outstanding > 0)) {
    const date = new Date(row.date);
    const year = String(date.getFullYear());
    const month = MONTHS[date.getMonth()]!;

    outstandingByYearMonth[year] ??= {};
    outstandingByYearMonth[year][month] ??= {
      invoiceCount: 0,
      outstandingAmount: 0,
      invoices: [],
    };

    const bucket = outstandingByYearMonth[year][month];

    bucket.invoiceCount += 1;
    bucket.outstandingAmount += row.outstanding;
    bucket.invoices.push({
      invoiceId: row.invoiceId,
      invoiceNumber: row.invoiceNumber,
      amount: row.amount,
      outstanding: row.outstanding,
      date: row.date,
    });
  }

  const sortedOutstandingByYearMonth = Object.fromEntries(
    Object.entries(outstandingByYearMonth)
      .sort(([yearA], [yearB]) => Number(yearA) - Number(yearB))
      .map(([year, months]) => [
        year,
        Object.fromEntries(
          Object.entries(months).sort(
            ([monthA], [monthB]) =>
              MONTHS.indexOf(monthA) - MONTHS.indexOf(monthB),
          ),
        ),
      ]),
  );

  const collectionRate =
    invoiced > 0 ? (collected / invoiced) * 100 : 0;
  const eligibleOrders = Math.max(ordersTotal - ordersCancelled, 0);
  const orderCompletionRate = eligibleOrders > 0
    ? (Math.min(ordersCompleted, eligibleOrders) / eligibleOrders) * 100
    : 0;

  const managementInsights = [
    outstanding > 0
      ? `Unpaid customer balances total ₦${outstanding.toLocaleString()}.`
      : "There are no unpaid customer balances.",

    unpickedGarments.length > 0
      ? `${unpickedGarments.length.toLocaleString()} garments remain unpicked from the selected order period.`
      : "There are no unpicked garments from the selected order period.",

    eligibleOrders > 0
      ? `Order completion is ${orderCompletionRate.toFixed(1)}% (${ordersCompleted.toLocaleString()} of ${eligibleOrders.toLocaleString()} non-cancelled orders).`
      : "No non-cancelled orders were recorded for the selected period.",

    invoiced > 0
      ? `Collection performance is ${collectionRate.toFixed(1)}%.`
      : "No issued invoices exist for the selected period.",

    pickupGarments.length > 0
      ? `${pickupGarments.length.toLocaleString()} garments were picked up during the selected period.`
      : "No garment pickup events were recorded during the selected period.",

    recognizedExpenseTotal > 0
      ? `Approved recognized expenses total ₦${recognizedExpenseTotal.toLocaleString()}.`
      : "No approved recognized expenses were recorded during the selected period.",
  ];

  return {
    period: {
      from: range.from ?? null,
      to: range.to ?? null,
    },

    orders: {
      total: ordersTotal,
      orderValue: ordersValue._sum.orderTotal ?? 0,
      completed: ordersCompleted,
      cancelled: ordersCancelled,
      completionRate: orderCompletionRate,
    },

    invoices: {
      total: invoices.length,
      totalAmount: invoiced,
      collectedAmount: collected,
      outstandingAmount: outstanding,
      collectionRate,
      collectionStatement: invoiceRows,
      outstandingByYearMonth: sortedOutstandingByYearMonth,
    },

    payments: {
      received: grossReceived,
      accountCredits: customerAccountCredits,
      accountApplied: customerAccountApplied,
      refunded: refundAmount,
      netReceived: grossReceived - refundAmount,
      byMethod,
    },

    expenses: { total: recognizedExpenseTotal, items: expenses },

    pickup: {
      pickedUpCount: pickupGarments.length,
      unpickedCount: unpickedGarments.length,
      totalGarments,
    },

    customers: {
      active: customersActive,
    },

    inventory: {
      stockItems: inventoryItems,
      movements: inventoryMovements,
    },

    managementInsights,
  };
}


/**
 * Daily operational snapshot for the active branch.
 * The business-configured timezone determines the local calendar day.
 * Payment and pickup events are dated by the event timestamp, not by the
 * invoice/order creation date.
 */
function localMidnightAsUtc(date: Date, timeZone: string) {
  const target = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    0,
    0,
    0,
  );
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  let candidate = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = formatter.formatToParts(new Date(candidate));
    const value = (type: string) => Number(
      parts.find((item) => item.type === type)?.value ?? 0,
    );
    const represented = Date.UTC(
      value("year"),
      value("month") - 1,
      value("day"),
      value("hour"),
      value("minute"),
      value("second"),
    );
    const adjustment = target - represented;
    candidate += adjustment;
    if (adjustment === 0) break;
  }

  return new Date(candidate);
}

export async function getTodaysReport(scope: ReportsScope) {
  const business = await prisma.business.findUnique({
    where: { id: scope.businessId },
    select: { timezone: true },
  });
  const timeZone = business?.timezone || "Africa/Lagos";
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  const date = `${part("year")}-${part("month")}-${part("day")}`;
  const [year, month, day] = date.split("-").map(Number);
  const localToday = new Date(Date.UTC(year!, month! - 1, day!));
  const localTomorrow = new Date(Date.UTC(year!, month! - 1, day! + 1));
  const from = localMidnightAsUtc(localToday, timeZone);
  const to = localMidnightAsUtc(localTomorrow, timeZone);

  const invoicePaymentWhere = {
    businessId: scope.businessId,
    branchId: scope.branchId,
    status: "POSTED" as const,
    createdAt: { gte: from, lt: to },
  };
  const receivedOrderWhere = {
    businessId: scope.businessId,
    branchId: scope.branchId,
    createdAt: { gte: from, lt: to },
  };
  const pickupOrderWhere = {
    businessId: scope.businessId,
    branchId: scope.branchId,
    status: "PICKED_UP" as const,
    pickedUpAt: { gte: from, lt: to },
  };

  const [
    paymentCount,
    paymentsReceived,
    refunds,
    accountCreditCount,
    accountCredits,
    pickupOrderCount,
    receivedOrders,
    pickupOrders,
  ] = await Promise.all([
      prisma.payment.count({
        where: { ...invoicePaymentWhere, type: "PAYMENT", method: { not: "PAY_FROM_ACCOUNT" } },
      }),
      prisma.payment.aggregate({
        where: { ...invoicePaymentWhere, type: "PAYMENT", method: { not: "PAY_FROM_ACCOUNT" } },
        _sum: { amount: true },
      }),
      prisma.payment.aggregate({
        where: { ...invoicePaymentWhere, type: "REFUND" },
        _sum: { amount: true },
      }),
      prisma.customerAccountTransaction.count({
        where: { businessId: scope.businessId, branchId: scope.branchId, type: "CREDIT", createdAt: { gte: from, lt: to } },
      }),
      prisma.customerAccountTransaction.aggregate({
        where: { businessId: scope.businessId, branchId: scope.branchId, type: "CREDIT", createdAt: { gte: from, lt: to } },
        _sum: { amount: true },
      }),
      prisma.order.count({ where: pickupOrderWhere }),
      prisma.order.aggregate({
        where: receivedOrderWhere,
        _sum: { orderTotal: true },
      }),
      prisma.order.aggregate({
        where: pickupOrderWhere,
        _sum: { orderTotal: true },
      }),
    ]);

  const accountCreditAmount = accountCredits._sum.amount ?? 0;
  const received = (paymentsReceived._sum.amount ?? 0) + accountCreditAmount;
  const refunded = refunds._sum.amount ?? 0;

  return {
    date,
    timeZone,
    period: { from, to },
    orders: {
      orderValueReceived: receivedOrders._sum.orderTotal ?? 0,
    },
    payments: {
      transactionCount: paymentCount + accountCreditCount,
      amountReceived: received,
      accountCredits: accountCreditAmount,
      refundAmount: refunded,
      netCollected: received - refunded,
    },
    pickups: {
      orderCount: pickupOrderCount,
      orderValue: pickupOrders._sum.orderTotal ?? 0,
    },
  };
}
