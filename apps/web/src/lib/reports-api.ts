import { apiFetch } from "./api-client.js";

export interface ReportsDateRange {
  from?: string;
  to?: string;
}

export interface DashboardReport {
  period: {
    from: string | null;
    to: string | null;
  };
  orders: {
    total: number;
    orderValue: number;
    completed: number;
    cancelled: number;
    completionRate: number;
  };
  invoices: {
    total: number;
    totalAmount: number;
    outstandingAmount: number;
    collectedAmount: number;
    collectionRate: number;
    collectionStatement: Array<{
      invoiceId: string;
      invoiceNumber: string;
      amount: number;
      collected: number;
      outstanding: number;
      date: string;
      status: string;
    }>;
    outstandingByYearMonth: Record<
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
            date: string;
          }>;
        }
      >
    >;
  };
  payments: {
    received: number;
    accountCredits: number;
    accountApplied: number;
    refunded: number;
    netReceived: number;
    byMethod: { CASH: number; POS: number; TRANSFER: number; PAY_FROM_ACCOUNT: number };
  };
  expenses: {
    total: number;
    items: Array<{ id: string; description: string; category: string; incurredAt: string; amount: number; reference: string | null; note: string | null }>;
  };
  pickup: {
    pickedUpCount: number;
    unpickedCount: number;
    totalGarments: number;
  };
  customers: {
    active: number;
  };
  inventory: {
    stockItems: number;
    movements: number;
  };
  managementInsights: string[];
}

interface AuthOptions {
  accessToken: string | null;
}

function buildQuery(params: ReportsDateRange): string {
  const query = new URLSearchParams();

  if (params.from) {
    query.set("from", params.from);
  }

  if (params.to) {
    query.set("to", params.to);
  }

  const qs = query.toString();
  return qs ? `?${qs}` : "";
}

export async function getDashboardReport(
  range: ReportsDateRange = {},
  auth: AuthOptions,
  branchId: string | null,
): Promise<DashboardReport> {
  return apiFetch<DashboardReport>(
    `/reports/dashboard${buildQuery(range)}`,
    {
      accessToken: auth.accessToken,
      branchId,
    },
  );
}


export interface AnnualReport {
  period: {
    year: number;
    from: string;
    to: string;
  };
  currencyCode: string;
  revenue: {
    grossPaymentsReceived: number;
    refunds: number;
    netRevenue: number;
  };
  expenses: {
    explicit: number;
    salary: number;
    total: number;
    byCategory: Record<string, number>;
  };
  profitOrLoss: {
    amount: number;
    type: "PROFIT" | "LOSS";
  };
  collection: {
    annualInvoiceCount: number;
    annualInvoiceAmount: number;
    annualCollectedAmount: number;
    annualOutstandingAmount: number;
    collectionRate: number;
    yearEndOutstandingAmount: number;
  };
  outstandingByYearMonth: DashboardReport["invoices"]["outstandingByYearMonth"];
  monthlyTrend: Array<{
    month: string;
    grossPaymentsReceived: number;
    refunds: number;
    netRevenue: number;
    explicitExpenses: number;
    salaryExpense: number;
    totalExpenses: number;
    profitOrLoss: number;
  }>;
  branchSummary: Record<string, {
    revenue: number;
    refunds: number;
    netRevenue: number;
    expenses: number;
    salary: number;
    totalExpenses: number;
    profitOrLoss: number;
  }>;
  operationalSummary: {
    totalOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    completionRate: number;
  };
  managementInsights: string[];
}

export async function getAnnualReport(
  year: number,
  auth: AuthOptions,
  branchId: string | null,
): Promise<AnnualReport> {
  return apiFetch<AnnualReport>(
    `/reports/annual?year=${encodeURIComponent(year)}`,
    {
      accessToken: auth.accessToken,
      branchId,
    },
  );
}


export interface TodaysReport {
  date: string;
  timeZone: string;
  period: { from: string; to: string };
  orders: {
    orderValueReceived: number;
  };
  payments: {
    transactionCount: number;
    amountReceived: number;
    accountCredits: number;
    refundAmount: number;
    netCollected: number;
  };
  pickups: {
    orderCount: number;
    orderValue: number;
  };
}

export async function getTodaysReport(
  auth: AuthOptions,
  branchId: string | null,
): Promise<TodaysReport> {
  return apiFetch<TodaysReport>("/reports/today", {
    accessToken: auth.accessToken,
    branchId,
  });
}

export function emailOperationalReport(
  input: { recipientEmail: string; from?: string; to?: string },
  auth: AuthOptions,
  branchId: string | null,
): Promise<{ status: "SUBMITTED"; providerMessageId: string }> {
  return apiFetch<{ status: "SUBMITTED"; providerMessageId: string }>("/reports/email", {
    method: "POST",
    accessToken: auth.accessToken,
    branchId,
    body: JSON.stringify(input),
  });
}

export function emailAnnualOperationalReport(
  input: { recipientEmail: string; year: number },
  auth: AuthOptions,
  branchId: string | null,
): Promise<{ status: "SUBMITTED"; providerMessageId: string }> {
  return apiFetch<{ status: "SUBMITTED"; providerMessageId: string }>("/reports/annual/email", {
    method: "POST",
    accessToken: auth.accessToken,
    branchId,
    body: JSON.stringify(input),
  });
}


export interface OperationalReportConfig {
  id: string; businessId: string; enabled: boolean;
  dailyEnabled: boolean; dailyHour: number; dailyMinute: number; dailyEmailEnabled: boolean; dailyWhatsappEnabled: boolean;
  monthlyEnabled: boolean; monthlyDayOfMonth: number; monthlyHour: number; monthlyMinute: number; monthlyEmailEnabled: boolean; monthlyWhatsappEnabled: boolean;
  annualEnabled: boolean; annualMonth: number; annualDayOfMonth: number; annualHour: number; annualMinute: number; annualEmailEnabled: boolean; annualWhatsappEnabled: boolean;
  createdAt: string; updatedAt: string;
}

export async function sendCustomOperationalReport(range: { from?: string; to?: string }, auth: AuthOptions, branchId: string | null): Promise<{ submitted: number; failed: number; skipped: number; message: string; period?: string }> {
  return apiFetch<{ submitted: number; failed: number; skipped: number; message: string; period?: string }>("/reports/operational-delivery/send", { method: "POST", accessToken: auth.accessToken, branchId, body: JSON.stringify(range) });
}

export async function getOperationalReportConfig(auth: AuthOptions): Promise<OperationalReportConfig> {
  return apiFetch<OperationalReportConfig>("/reports/operational-delivery/config", { accessToken: auth.accessToken });
}

export async function updateOperationalReportConfig(config: Omit<OperationalReportConfig, "id" | "businessId" | "createdAt" | "updatedAt">, auth: AuthOptions): Promise<OperationalReportConfig> {
  return apiFetch<OperationalReportConfig>("/reports/operational-delivery/config", { method: "PUT", accessToken: auth.accessToken, body: JSON.stringify(config) });
}
