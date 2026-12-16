import { apiFetch } from "./api-client.js";
import type { SubscriptionPlan } from "./subscriptions-api.js";

export interface PlatformBusiness {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  logoUrl: string | null;
  isActive: boolean;
  suspendedUntil?: string | null;
  suspensionReason?: string | null;
  archivedAt?: string | null;
  owner?: {
    fullName: string;
    email: string;
  } | null;
  createdAt: string;
  updatedAt: string;
  subscription: {
    id: string;
    plan: "DAILY" | "WEEKLY" | "MONTHLY" | "QUARTERLY" | "YEARLY";
    status: "ACTIVE" | "EXPIRED" | "CANCELLED";
    cancelAtPeriodEnd?: boolean;
    cancelledAt?: string | null;
    cancellationReason?: string | null;
    startsAt: string;
    endsAt: string;
  } | null;
  _count: {
    users: number;
    customers: number;
    orders: number;
    branches: number;
  };
}

export interface PlatformOverview {
  generatedAt: string;
  totals: {
    businesses: number;
    activeBusinesses: number;
    inactiveBusinesses: number;
    users: number;
    customers: number;
    orders: number;
  };
  subscriptions: {
    total: number;
    active: number;
    expired: number;
  };
  revenue: {
    paymentCount: number;
    totalCollected: number;
  };
  recentBusinesses: PlatformBusiness[];
}

export interface PlatformRevenueAnalytics {
  generatedAt: string;
  grossPayments: number;
  refunds: number;
  netCollected: number;
  paymentCount: number;
  refundCount: number;
  subscriptionPayments: {
    amount: number;
    count: number;
  };
  methodBreakdown: {
    CASH: {
      payments: number;
      refunds: number;
      net: number;
    };
    TRANSFER: {
      payments: number;
      refunds: number;
      net: number;
    };
    POS: {
      payments: number;
      refunds: number;
      net: number;
    };
  };
}

export interface PlatformGrowthSeries {
  total: number;
  monthly: Array<{
    month: string;
    count: number;
  }>;
}

export interface PlatformGrowthAnalytics {
  generatedAt: string;
  businesses: PlatformGrowthSeries;
  users: PlatformGrowthSeries;
  customers: PlatformGrowthSeries;
  orders: PlatformGrowthSeries;
}

export interface PlatformGlobalCountryStatistics {
  countryCode: string;
  businesses: number;
  activeBusinesses: number;
  inactiveBusinesses: number;
  users: number;
  customers: number;
  orders: number;
  branches: number;
}

export interface PlatformGlobalStatistics {
  generatedAt: string;
  totals: {
    businesses: number;
    activeBusinesses: number;
    inactiveBusinesses: number;
    users: number;
    customers: number;
    orders: number;
    branches: number;
    countries: number;
  };
  countries: PlatformGlobalCountryStatistics[];
}

export interface PlatformConfiguration {
  id: string;
  allowNewBusinessRegistration: boolean;
  maintenanceMode: boolean;
  whatsappMessagingEnabled: boolean;
  automatedNotificationsEnabled: boolean;
  offlineSyncEnabled: boolean;
  newBusinessFreeAccessValue: number;
  newBusinessFreeAccessUnit: "DAYS" | "WEEKS" | "MONTHS" | "YEARS";
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpdatePlatformConfigurationInput {
  allowNewBusinessRegistration?: boolean;
  maintenanceMode?: boolean;
  whatsappMessagingEnabled?: boolean;
  automatedNotificationsEnabled?: boolean;
  offlineSyncEnabled?: boolean;
  newBusinessFreeAccessValue?: number;
  newBusinessFreeAccessUnit?: "DAYS" | "WEEKS" | "MONTHS" | "YEARS";
  expectedVersion?: number;
}

export async function getPlatformConfiguration(
  accessToken: string | null,
): Promise<PlatformConfiguration> {
  return apiFetch<PlatformConfiguration>("/platform/configuration", {
    accessToken,
  });
}

export async function updatePlatformConfiguration(
  input: UpdatePlatformConfigurationInput,
  accessToken: string | null,
): Promise<PlatformConfiguration> {
  return apiFetch<PlatformConfiguration>("/platform/configuration", {
    method: "PATCH",
    accessToken,
    body: JSON.stringify(input),
  });
}

export interface PlatformHealth {
  status: "healthy" | "degraded";
  api: "healthy";
  database: "healthy" | "unhealthy";
  env: string;
  checkedAt: string;
}

export interface PlatformSubscriptionPrice {
  id: string;
  plan: SubscriptionPlan;
  countryCode: string;
  currencyCode: string;
  amount: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertPlatformSubscriptionPriceInput {
  plan: SubscriptionPlan;
  countryCode: string;
  currencyCode: string;
  amount: number;
  isActive?: boolean;
}

export interface PlatformPaymentProvider {
  id: string;
  platformConfigId: string;
  providerKey: string;
  displayName: string;
  enabled: boolean;
  supportedCountries: unknown;
  supportedCurrencies: unknown;
  supportedMethods: unknown;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertPlatformPaymentProviderInput {
  providerKey: string;
  displayName: string;
  enabled?: boolean;
  supportedCountries: string[];
  supportedCurrencies: string[];
  supportedMethods: string[];
  displayOrder?: number;
}

export interface PlatformPaymentMethod {
  id: string;
  platformConfigId: string;
  methodKey: string;
  displayName: string;
  providerKey: string | null;
  enabled: boolean;
  supportedCountries: unknown;
  supportedCurrencies: unknown;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertPlatformPaymentMethodInput {
  methodKey: string;
  displayName: string;
  providerKey?: string | null;
  enabled?: boolean;
  supportedCountries: string[];
  supportedCurrencies: string[];
  displayOrder?: number;
}

export async function getPlatformSubscriptionPrices(
  accessToken: string | null,
): Promise<PlatformSubscriptionPrice[]> {
  return apiFetch<PlatformSubscriptionPrice[]>("/platform/subscription-prices", {
    accessToken,
  });
}

export async function upsertPlatformSubscriptionPrice(
  input: UpsertPlatformSubscriptionPriceInput,
  accessToken: string | null,
): Promise<PlatformSubscriptionPrice> {
  return apiFetch<PlatformSubscriptionPrice>("/platform/subscription-prices", {
    method: "POST",
    accessToken,
    body: JSON.stringify(input),
  });
}

export async function updatePlatformSubscriptionPriceStatus(
  id: string,
  isActive: boolean,
  accessToken: string | null,
): Promise<PlatformSubscriptionPrice> {
  return apiFetch<PlatformSubscriptionPrice>(
    `/platform/subscription-prices/${encodeURIComponent(id)}/status`,
    {
      method: "PATCH",
      accessToken,
      body: JSON.stringify({ isActive }),
    },
  );
}

export async function getPlatformPaymentProviders(
  accessToken: string | null,
): Promise<PlatformPaymentProvider[]> {
  return apiFetch<PlatformPaymentProvider[]>("/platform/payment-providers", {
    accessToken,
  });
}

export async function upsertPlatformPaymentProvider(
  input: UpsertPlatformPaymentProviderInput,
  accessToken: string | null,
): Promise<PlatformPaymentProvider> {
  return apiFetch<PlatformPaymentProvider>("/platform/payment-providers", {
    method: "POST",
    accessToken,
    body: JSON.stringify(input),
  });
}

export async function updatePlatformPaymentProviderStatus(
  id: string,
  enabled: boolean,
  accessToken: string | null,
): Promise<PlatformPaymentProvider> {
  return apiFetch<PlatformPaymentProvider>(
    `/platform/payment-providers/${encodeURIComponent(id)}/status`,
    {
      method: "PATCH",
      accessToken,
      body: JSON.stringify({ enabled }),
    },
  );
}

export async function deletePlatformPaymentProvider(
  id: string,
  accessToken: string | null,
): Promise<{ id: string; removed: boolean }> {
  return apiFetch<{ id: string; removed: boolean }>(
    `/platform/payment-providers/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      accessToken,
    },
  );
}

export async function getPlatformPaymentMethods(
  accessToken: string | null,
): Promise<PlatformPaymentMethod[]> {
  return apiFetch<PlatformPaymentMethod[]>("/platform/payment-methods", {
    accessToken,
  });
}

export async function upsertPlatformPaymentMethod(
  input: UpsertPlatformPaymentMethodInput,
  accessToken: string | null,
): Promise<PlatformPaymentMethod> {
  return apiFetch<PlatformPaymentMethod>("/platform/payment-methods", {
    method: "POST",
    accessToken,
    body: JSON.stringify(input),
  });
}

export async function updatePlatformPaymentMethodStatus(
  id: string,
  enabled: boolean,
  accessToken: string | null,
): Promise<PlatformPaymentMethod> {
  return apiFetch<PlatformPaymentMethod>(
    `/platform/payment-methods/${encodeURIComponent(id)}/status`,
    {
      method: "PATCH",
      accessToken,
      body: JSON.stringify({ enabled }),
    },
  );
}

export async function deletePlatformPaymentMethod(
  id: string,
  accessToken: string | null,
): Promise<{ id: string; removed: boolean }> {
  return apiFetch<{ id: string; removed: boolean }>(
    `/platform/payment-methods/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      accessToken,
    },
  );
}

export async function getPlatformHealth(
  accessToken: string | null,
): Promise<PlatformHealth> {
  return apiFetch<PlatformHealth>("/platform/health", {
    accessToken,
  });
}

export interface PlatformAuditLog {
  id: string;
  timestamp: string;
  businessId: string | null;
  branchId: string | null;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  correlationId: string | null;
}

export async function getPlatformOverview(
  accessToken: string | null,
): Promise<PlatformOverview> {
  return apiFetch<PlatformOverview>("/platform/overview", {
    accessToken,
  });
}

export async function getPlatformRevenueAnalytics(
  accessToken: string | null,
): Promise<PlatformRevenueAnalytics> {
  return apiFetch<PlatformRevenueAnalytics>("/platform/revenue", {
    accessToken,
  });
}

export async function getPlatformGrowthAnalytics(
  accessToken: string | null,
): Promise<PlatformGrowthAnalytics> {
  return apiFetch<PlatformGrowthAnalytics>("/platform/growth", {
    accessToken,
  });
}

export async function getPlatformGlobalStatistics(
  accessToken: string | null,
): Promise<PlatformGlobalStatistics> {
  return apiFetch<PlatformGlobalStatistics>("/platform/global-statistics", {
    accessToken,
  });
}

export async function getPlatformBusinesses(
  accessToken: string | null,
): Promise<PlatformBusiness[]> {
  return apiFetch<PlatformBusiness[]>("/platform/businesses", {
    accessToken,
  });
}

export interface PlatformBusinessDetails extends PlatformBusiness {
  subscription: PlatformBusiness["subscription"];
  _count: PlatformBusiness["_count"] & {
    services: number;
    invoices: number;
    payments: number;
  };
  recentUsers: Array<{
    id: string;
    fullName: string;
    email: string;
    role: string;
    isActive: boolean;
    createdAt: string;
  }>;
  recentBranches: Array<{
    id: string;
    name: string;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
  }>;
  recentAuditLogs: Array<{
    id: string;
    timestamp: string;
    actorUserId: string | null;
    action: string;
    entityType: string;
    entityId: string | null;
    metadata: unknown;
    correlationId: string | null;
  }>;
}

export async function getPlatformBusinessDetails(
  businessId: string,
  accessToken: string | null,
): Promise<PlatformBusinessDetails> {
  return apiFetch<PlatformBusinessDetails>(
    `/platform/businesses/${encodeURIComponent(businessId)}`,
    { accessToken },
  );
}

export async function getPlatformAuditLogs(
  accessToken: string | null,
  limit = 100,
): Promise<PlatformAuditLog[]> {
  return apiFetch<PlatformAuditLog[]>(
    `/platform/audit-logs?limit=${encodeURIComponent(limit)}`,
    { accessToken },
  );
}

export async function activatePlatformBusiness(
  businessId: string,
  accessToken: string | null,
): Promise<PlatformBusiness> {
  return apiFetch<PlatformBusiness>(
    `/platform/businesses/${businessId}/activate`,
    {
      method: "POST",
      accessToken,
    },
  );
}

export async function deactivatePlatformBusiness(
  businessId: string,
  accessToken: string | null,
): Promise<PlatformBusiness> {
  return apiFetch<PlatformBusiness>(
    `/platform/businesses/${businessId}/deactivate`,
    {
      method: "POST",
      accessToken,
    },
  );
}


export async function deletePlatformSubscriptionPrice(
  id: string,
  accessToken: string | null,
) {
  return apiFetch<{ id: string; deleted: boolean }>(
    `/platform/subscription-prices/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      accessToken,
    },
  );
}


export type PlatformAdminSubscriptionPlan = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export async function renewPlatformBusinessSubscription(
  businessId: string,
  plan: PlatformAdminSubscriptionPlan,
  accessToken: string | null,
): Promise<PlatformBusiness["subscription"]> {
  return apiFetch<PlatformBusiness["subscription"]>(
    `/platform/businesses/${businessId}/subscription`,
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ plan }),
    },
  );
}


export async function cancelPlatformBusinessSubscription(
  businessId: string,
  when: "IMMEDIATE" | "PERIOD_END",
  reason: string,
  accessToken: string | null,
) {
  return apiFetch<NonNullable<PlatformBusiness["subscription"]>>(
    `/platform/businesses/${encodeURIComponent(businessId)}/subscription/cancel`,
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ when, reason }),
    },
  );
}


export async function suspendPlatformBusiness(businessId: string, durationDays: number, reason: string, accessToken: string | null) {
  return apiFetch<{ id: string; name: string; isActive: boolean; suspendedUntil: string; suspensionReason: string; updatedAt: string }>(`/platform/businesses/${encodeURIComponent(businessId)}/suspend`, { method: "POST", accessToken, body: JSON.stringify({ durationDays, reason }) });
}

export async function clearPlatformBusinessSuspension(businessId: string, accessToken: string | null) {
  return apiFetch<{ id: string; name: string; isActive: boolean; suspendedUntil: null; suspensionReason: null; updatedAt: string }>(`/platform/businesses/${encodeURIComponent(businessId)}/suspension/clear`, { method: "POST", accessToken });
}

export interface PlatformAnnouncement { broadcastId: string; title: string; body: string; publishedAt: string; expiresAt: string | null; displayDurationMinutes: number; recipientCount: number; readCount: number; dismissedCount: number; businessCount: number; }
export async function getPlatformMessages(accessToken: string | null) { return apiFetch<PlatformAnnouncement[]>("/platform/messages", { accessToken }); }
export async function createPlatformMessage(input: { title: string; body: string; businessId?: string; publishedAt?: string; expiresAt?: string; displayDurationMinutes: number }, accessToken: string | null) {
 return apiFetch<{ broadcastId: string; recipientCount: number; businessCount: number; publishedAt: string; expiresAt: string | null }>("/platform/messages", { method: "POST", accessToken, body: JSON.stringify(input) });
}

export async function archivePlatformBusiness(businessId: string, accessToken: string | null) {
  return apiFetch<{ id: string; name: string; isActive: boolean; archivedAt: string; updatedAt: string }>(
    `/platform/businesses/${encodeURIComponent(businessId)}/archive`,
    { method: "POST", accessToken },
  );
}


export async function permanentlyDeletePlatformBusiness(
  businessId: string,
  confirmation: string,
  authorizationToken: string,
  accessToken: string | null,
) {
  return apiFetch<{ deleted: true; businessId: string; businessName: string }>(
    `/platform/businesses/${encodeURIComponent(businessId)}/permanent`,
    {
      method: "DELETE",
      accessToken,
      sensitiveAuthorization: authorizationToken,
      body: JSON.stringify({ confirmation }),
    },
  );
}


export interface PlatformCallingAccess {
  globallyEnabled: boolean;
  grantNewBusinesses: boolean;
  endpointConfigured: boolean;
  serverUrlConfigured: boolean;
  businesses: Array<{
    id: string; name: string; slug: string; isActive: boolean; archivedAt: string | null;
    callingAccess: { granted: boolean; grantedAt: string | null; revokedAt: string | null; updatedAt: string | null };
  }>;
}

export async function getPlatformCallingAccess(accessToken: string | null): Promise<PlatformCallingAccess> {
  return apiFetch<PlatformCallingAccess>("/platform/calling-access", { accessToken });
}

export async function updatePlatformCallingGlobal(input: { enabled: boolean; grantNewBusinesses?: boolean }, accessToken: string | null) {
  return apiFetch<{ globallyEnabled: boolean; grantNewBusinesses: boolean }>("/platform/calling-access/global", {
    method: "PATCH", accessToken, body: JSON.stringify(input),
  });
}

export async function updatePlatformCallingGrants(input: { mode: "ALL" | "SELECTED"; granted: boolean; businessIds?: string[] }, accessToken: string | null) {
  return apiFetch<{ mode: "ALL" | "SELECTED"; granted: boolean; affectedCount: number; businessIds: string[] }>("/platform/calling-access/grants", {
    method: "POST", accessToken, body: JSON.stringify(input),
  });
}
