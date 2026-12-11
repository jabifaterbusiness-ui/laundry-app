import { apiFetch } from "./api-client.js";

export interface StaffAccessPerson {
  id: string;
  fullName: string;
  email: string;
  role: string;
  staffAccessWindowEnabled: boolean | null;
  staffAccessStartTime: string | null;
  staffAccessEndTime: string | null;
  staffAccessBlockedUntil: string | null;
}

export interface StaffAccessPolicy {
  business: {
    id: string;
    timezone: string;
    staffAccessWindowEnabled: boolean;
    staffAccessStartTime: string;
    staffAccessEndTime: string;
  };
  branch: {
    id: string;
    name: string;
    staffAccessWindowEnabled: boolean | null;
    staffAccessStartTime: string | null;
    staffAccessEndTime: string | null;
  };
  staff: StaffAccessPerson[];
}

export interface StaffAccessPolicyUpdate {
  business: {
    enabled: boolean;
    startTime: string;
    endTime: string;
  };
  branch: {
    enabled: boolean | null;
    startTime: string | null;
    endTime: string | null;
  };
  staff: Array<{
    userId: string;
    enabled: boolean | null;
    startTime: string | null;
    endTime: string | null;
    blockedUntil: string | null;
  }>;
}

export function getStaffAccessPolicy(accessToken: string, branchId: string) {
  return apiFetch<StaffAccessPolicy>("/staff-access", {
    accessToken,
    branchId,
  });
}

export function updateStaffAccessPolicy(
  input: StaffAccessPolicyUpdate,
  accessToken: string,
  branchId: string,
) {
  return apiFetch<StaffAccessPolicy>("/staff-access", {
    method: "PUT",
    accessToken,
    branchId,
    body: JSON.stringify(input),
  });
}

export function getStaffAccessStatus(accessToken: string, branchId: string) {
  return apiFetch<{ allowed: boolean }>("/staff-access/me", {
    accessToken,
    branchId,
  });
}
