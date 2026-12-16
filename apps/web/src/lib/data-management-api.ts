import { apiFetch, ApiError } from "./api-client.js";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

export interface MigrationCandidate {
  sourceRow: number;
  sourceFile: string;
  legacyId?: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  notes?: string;
}

export interface MigrationSummary {
  files: number;
  tables: number;
  records: number;
  supported: { customers: number };
  unsupported: Array<{ file: string; table: string; rows: number; reason: string }>;
  warnings: string[];
  errors: string[];
  customerPreview: MigrationCandidate[];
  customerHeaders: string[];
  customerMapping: { name?: string; firstName?: string; lastName?: string; phone?: string; email?: string; address?: string; notes?: string };
}

export interface MigrationAnalysisResponse {
  job: { id: string; status: string; sourceType: string; sourceName: string };
  summary: MigrationSummary;
}

async function parseError(res: Response): Promise<never> {
  const body = await res.json().catch(() => ({}));
  throw new ApiError(body?.error?.message ?? `Request failed with status ${res.status}`, res.status);
}

export async function analyzeMigration(file: File, auth: { accessToken: string | null }): Promise<MigrationAnalysisResponse> {
  const res = await fetch(`${API_BASE_URL}/migrations/jobs/analyze`, {
    method: "POST",
    headers: {
      ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
      "Content-Type": file.type || "application/octet-stream",
      "X-File-Name": file.name,
    },
    body: file,
  });
  if (!res.ok) return parseError(res);
  return res.json() as Promise<MigrationAnalysisResponse>;
}

export type MigrationJobResponse = {
  id: string;
  sourceType: string;
  sourceName: string;
  status: string;
  summary: MigrationSummary | null;
  files: unknown[];
  issues: unknown[];
};

export async function getMigrationJob(
  jobId: string,
  auth: { accessToken: string | null },
): Promise<MigrationJobResponse> {
  return apiFetch<MigrationJobResponse>(
    `/migrations/jobs/${encodeURIComponent(jobId)}`,
    {
      method: "GET",
      accessToken: auth.accessToken,
    },
  );
}

export async function importMigrationJob(jobId: string, duplicatePolicy: "skip" | "merge" | "create", mapping: MigrationSummary["customerMapping"], auth: { accessToken: string | null }) {
  return apiFetch<{ imported: { customersCreated: number; customersMerged: number; customersSkipped: number; invalidRows: number } }>(`/migrations/jobs/${jobId}/import`, {
    method: "POST",
    accessToken: auth.accessToken,
    body: JSON.stringify({ duplicatePolicy, confirm: true, mapping }),
  });
}

export async function exportBackup(
  auth: { accessToken: string | null },
): Promise<Blob> {
  const res = await fetch(`${API_BASE_URL}/migrations/backup/export`, {
    method: "POST",
    headers: {
      ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
    },
  });
  if (!res.ok) return parseError(res);
  return res.blob();
}


export async function exportBranchBackup(
  branchId: string,
  auth: { accessToken: string | null },
): Promise<Blob> {
  const res = await fetch(`${API_BASE_URL}/branches/${encodeURIComponent(branchId)}/backup/export`, {
    method: "POST",
    headers: {
      ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
      "X-Branch-Id": branchId,
    },
  });
  if (!res.ok) return parseError(res);
  return res.blob();
}

export async function getBranchRestorePassword(
  branchId: string,
  auth: { accessToken: string | null },
): Promise<{ password: string }> {
  const res = await fetch(`${API_BASE_URL}/branches/${encodeURIComponent(branchId)}/backup/restore-password`, {
    headers: {
      ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
      "X-Branch-Id": branchId,
    },
  });
  if (!res.ok) return parseError(res);
  return res.json() as Promise<{ password: string }>;
}

export async function setBranchRestorePassword(
  branchId: string,
  password: string,
  auth: { accessToken: string | null },
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/branches/${encodeURIComponent(branchId)}/backup/restore-password`, {
    method: "PUT",
    headers: {
      ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
      "X-Branch-Id": branchId,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) return parseError(res);
}

export async function restoreBranchBackup(
  file: File,
  branchId: string,
  restorationPassword: string,
  reason: string,
  auth: { accessToken: string | null; sensitiveAuthorization?: string | null },
): Promise<{ created: number; updated: number; counts: Record<string, number> }> {
  const res = await fetch(`${API_BASE_URL}/branches/${encodeURIComponent(branchId)}/backup/restore`, {
    method: "POST",
    headers: {
      ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
      ...(auth.sensitiveAuthorization ? { "X-Sensitive-Authorization": auth.sensitiveAuthorization } : {}),
      "X-Branch-Id": branchId,
      "X-Branch-Restore-Password": restorationPassword,
      "X-Restore-Reason": reason.trim(),
      "Content-Type": file.type || "application/octet-stream",
    },
    body: file,
  });
  if (!res.ok) return parseError(res);
  return res.json() as Promise<{ created: number; updated: number; counts: Record<string, number> }>;
}

export async function restoreBackup(
  file: File,
  password: string,
  organizationPassword: string,
  reason: string,
  auth: { accessToken: string | null; sensitiveAuthorization?: string | null },
) {
  const res = await fetch(`${API_BASE_URL}/migrations/backup/restore`, {
    method: "POST",
    headers: {
      ...(auth.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
      ...(auth.sensitiveAuthorization ? { "X-Sensitive-Authorization": auth.sensitiveAuthorization } : {}),
      "Content-Type": file.type || "application/octet-stream",
      ...(password ? { "X-Backup-Password": password } : {}),
      "X-Organization-Restore-Password": organizationPassword,
      "X-Restore-Reason": reason.trim(),
    },
    body: file,
  });
  if (!res.ok) return parseError(res);
  return res.json() as Promise<{
      business: number;
      branches: number;
      users: number;
      userBranches: number;
      customers: number;
      customerStatusHistory: number;
      services: number;
      colors: number;
      orderNumberSequence: number;
      orders: number;
      orderItems: number;
      garments: number;
      invoices: number;
      invoiceItems: number;
      invoiceHistory: number;
      payments: number;
      inventoryItems: number;
      inventoryStock: number;
      inventoryMovements: number;
      expenses: number;
      employeeCompensation: number;
      payrollPeriods: number;
      payrollRecords: number;
      payrollDeductions: number;
      payrollPayments: number;
      ious: number;
      loans: number;
      financialRepayments: number;
      businessRolePermissions: number;
      userPermissionOverrides: number;
      financialStatementConfig: number;
      financialStatementRecipients: number;
      financialStatements: number;
      financialStatementDeliveries: number;
      created: number;
      updated: number;
      mapped: number;
      skippedUsers: number;
    }>;
}

export function getBusinessRestorePassword(auth: { accessToken: string | null }) {
  return apiFetch<{ password: string }>("/migrations/backup/restore-password", { accessToken: auth.accessToken });
}

export function setBusinessRestorePassword(password: string, auth: { accessToken: string | null }) {
  return apiFetch<void>("/migrations/backup/restore-password", { method: "PUT", accessToken: auth.accessToken, body: JSON.stringify({ password }) });
}

export type CloudBackupProvider =
  | "GOOGLE_DRIVE"
  | "DROPBOX"
  | "S3_COMPATIBLE";

export type CloudBackupConnection = {
  id: string;
  provider: CloudBackupProvider;
  displayName: string;
  config: Record<string, unknown> | null;
  status: "PENDING" | "CONNECTED" | "ERROR";
  verifiedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CloudBackupRun = {
  id: string;
  scheduleId: string | null;
  connectionId: string;
  trigger: string;
  status: string;
  storageKey: string | null;
  checksumSha256: string | null;
  sizeBytes: string | null;
  startedAt: string | null;
  scheduledFor: string | null;
  completedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
};

export type CloudBackupSettings = {
  id: string;
  enabled: boolean;
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  dayOfWeek: number;
  dayOfMonth: number;
  hour: number;
  minute: number;
  timezone: string;
  retentionCount: number;
  destinationConnectionId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CloudBackupSchedule = {
  id: string;
  businessId: string;
  name: string;
  enabled: boolean;
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  dayOfWeek: number;
  dayOfMonth: number;
  hour: number;
  minute: number;
  clockFormat: "12H" | "24H";
  timezone: string;
  retentionCount: number;
  destinationConnectionId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CloudBackupScheduleInput = Omit<
  CloudBackupSchedule,
  "id" | "businessId" | "createdAt" | "updatedAt"
>;

type CloudAuth = {
  accessToken: string | null;
  sensitiveAuthorization?: string | null;
};

function cloudRequestOptions(auth: CloudAuth, method = "GET", body?: unknown) {
  return {
    method,
    accessToken: auth.accessToken,
    sensitiveAuthorization: auth.sensitiveAuthorization,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

export async function listCloudBackupConnections(
  auth: CloudAuth,
): Promise<CloudBackupConnection[]> {
  const result = await apiFetch<{ connections: CloudBackupConnection[] }>(
    "/migrations/backup/cloud/connections",
    cloudRequestOptions(auth),
  );
  return result.connections;
}

export async function createCloudBackupConnection(
  auth: CloudAuth,
  input: {
    provider: "S3_COMPATIBLE";
    displayName: string;
    config: { endpoint: string; region: string; bucket: string };
    credentials: {
      accessKeyId: string;
      secretAccessKey: string;
      sessionToken?: string;
    };
  },
): Promise<CloudBackupConnection> {
  const result = await apiFetch<{ connection: CloudBackupConnection }>(
    "/migrations/backup/cloud/connections",
    cloudRequestOptions(auth, "POST", input),
  );
  return result.connection;
}

export async function startCloudBackupOAuth(
  auth: CloudAuth,
  input: {
    provider: Exclude<CloudBackupProvider, "S3_COMPATIBLE">;
    displayName: string;
  },
): Promise<{ authorizationUrl: string }> {
  return apiFetch<{ authorizationUrl: string }>(
    "/migrations/backup/cloud/oauth/start",
    cloudRequestOptions(auth, "POST", input),
  );
}

export async function verifyCloudBackupConnection(
  connectionId: string,
  auth: CloudAuth,
): Promise<CloudBackupConnection> {
  const result = await apiFetch<{ connection: CloudBackupConnection }>(
    `/migrations/backup/cloud/connections/${encodeURIComponent(connectionId)}/verify`,
    cloudRequestOptions(auth, "POST", {}),
  );
  return result.connection;
}

export async function deleteCloudBackupConnection(
  connectionId: string,
  auth: CloudAuth,
): Promise<void> {
  await apiFetch<{ deleted: boolean }>(
    `/migrations/backup/cloud/connections/${encodeURIComponent(connectionId)}`,
    cloudRequestOptions(auth, "DELETE"),
  );
}

export async function createCloudBackupRun(
  connectionId: string,
  auth: CloudAuth,
  idempotencyKey: string,
): Promise<CloudBackupRun> {
  const result = await apiFetch<{ run: CloudBackupRun }>(
    "/migrations/backup/cloud/runs",
    cloudRequestOptions(auth, "POST", { connectionId, idempotencyKey }),
  );
  return result.run;
}

export function getCloudBackupIdempotencyKey(businessId: string, connectionId: string): string {
  const storageKey = `laundryangel:cloud-backup-run:${businessId}:${connectionId}`;
  const existing = sessionStorage.getItem(storageKey);
  if (existing && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(existing)) {
    return existing;
  }
  const generated = crypto.randomUUID();
  sessionStorage.setItem(storageKey, generated);
  return generated;
}

export function clearCloudBackupIdempotencyKey(businessId: string, connectionId: string): void {
  sessionStorage.removeItem(`laundryangel:cloud-backup-run:${businessId}:${connectionId}`);
}

export async function listCloudBackupRuns(
  auth: CloudAuth,
): Promise<CloudBackupRun[]> {
  const result = await apiFetch<{ runs: CloudBackupRun[] }>(
    "/migrations/backup/cloud/runs",
    cloudRequestOptions(auth),
  );
  return result.runs;
}

export async function getCloudBackupSettings(
  auth: CloudAuth,
): Promise<CloudBackupSettings> {
  const result = await apiFetch<{ settings: CloudBackupSettings }>(
    "/migrations/backup/cloud/settings",
    cloudRequestOptions(auth),
  );
  return result.settings;
}

export async function saveCloudBackupSettings(
  auth: CloudAuth,
  input: Omit<CloudBackupSettings, "id" | "createdAt" | "updatedAt">,
): Promise<CloudBackupSettings> {
  const {
    enabled,
    frequency,
    dayOfWeek,
    dayOfMonth,
    hour,
    minute,
    timezone,
    retentionCount,
    destinationConnectionId,
  } = input;

  const result = await apiFetch<{ settings: CloudBackupSettings }>(
    "/migrations/backup/cloud/settings",
    cloudRequestOptions(auth, "PUT", {
      enabled,
      frequency,
      dayOfWeek,
      dayOfMonth,
      hour,
      minute,
      timezone,
      retentionCount,
      destinationConnectionId,
    }),
  );
  return result.settings;
}

export async function listCloudBackupSchedules(
  auth: CloudAuth,
): Promise<CloudBackupSchedule[]> {
  const result = await apiFetch<{ schedules: CloudBackupSchedule[] }>(
    "/migrations/backup/cloud/schedules",
    cloudRequestOptions(auth),
  );
  return result.schedules;
}

export async function createCloudBackupSchedule(
  auth: CloudAuth,
  input: CloudBackupScheduleInput,
): Promise<CloudBackupSchedule> {
  const result = await apiFetch<{ schedule: CloudBackupSchedule }>(
    "/migrations/backup/cloud/schedules",
    cloudRequestOptions(auth, "POST", input),
  );
  return result.schedule;
}

export async function updateCloudBackupSchedule(
  scheduleId: string,
  auth: CloudAuth,
  input: Partial<CloudBackupScheduleInput>,
): Promise<CloudBackupSchedule> {
  const result = await apiFetch<{ schedule: CloudBackupSchedule }>(
    `/migrations/backup/cloud/schedules/${encodeURIComponent(scheduleId)}`,
    cloudRequestOptions(auth, "PATCH", input),
  );
  return result.schedule;
}

export async function deleteCloudBackupSchedule(
  scheduleId: string,
  auth: CloudAuth,
): Promise<void> {
  await apiFetch<{ deleted: boolean }>(
    `/migrations/backup/cloud/schedules/${encodeURIComponent(scheduleId)}`,
    cloudRequestOptions(auth, "DELETE"),
  );
}
