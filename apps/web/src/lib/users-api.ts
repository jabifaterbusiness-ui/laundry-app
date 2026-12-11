import { apiFetch } from "./api-client.js";

// Visible job title chosen by management. It is descriptive only and
// never determines access permissions.
export type UserRole = string;

export type UserStatus = "active" | "inactive" | "all";

export interface UserBranch {
  id: string;
  name: string;
  isActive: boolean;
}

export interface ManagedUser {
  id: string;
  email: string;
  username: string | null;
  fullName: string;
  phone?: string | null;
  role: UserRole;
  isActive: boolean;
  businessId: string;
  createdAt: string;
  updatedAt: string;
  branches: UserBranch[];
}

export interface ListUsersParams {
  accessToken: string;
  status?: UserStatus;
  search?: string;
  role?: UserRole;
}

export interface CreateUserInput {
  fullName: string;
  phone?: string;
  email: string;
  username?: string;
  password: string;
  role: UserRole;
  branchIds: string[];
}

export interface UpdateUserInput {
  fullName?: string;
  phone?: string | null;
  email?: string;
  username?: string | null;
  password?: string;
  role?: UserRole;
  branchIds?: string[];
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  address: string | null;
  orderReadyTimeFormat?: "12H" | "24H";
  defaultOrderReadyTime?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

function queryString(params: {
  status?: UserStatus;
  search?: string;
  role?: UserRole;
}) {
  const searchParams = new URLSearchParams();

  if (params.status) {
    searchParams.set("status", params.status);
  }

  if (params.search?.trim()) {
    searchParams.set("search", params.search.trim());
  }

  if (params.role) {
    searchParams.set("role", params.role);
  }

  const query = searchParams.toString();
  return query ? `?${query}` : "";
}

export function listUsers(params: ListUsersParams) {
  return apiFetch<ManagedUser[]>(
    `/users${queryString(params)}`,
    {
      accessToken: params.accessToken,
    },
  );
}

export function getUser(
  userId: string,
  accessToken: string,
) {
  return apiFetch<ManagedUser>(`/users/${userId}`, {
    accessToken,
  });
}

export function createUser(
  input: CreateUserInput,
  accessToken: string,
) {
  return apiFetch<ManagedUser>("/users", {
    method: "POST",
    accessToken,
    body: JSON.stringify(input),
  });
}

export function updateUser(
  userId: string,
  input: UpdateUserInput,
  accessToken: string,
) {
  return apiFetch<ManagedUser>(`/users/${userId}`, {
    method: "PATCH",
    accessToken,
    body: JSON.stringify(input),
  });
}

export function activateUser(
  userId: string,
  accessToken: string,
) {
  return apiFetch<ManagedUser>(`/users/${userId}/activate`, {
    method: "PATCH",
    accessToken,
  });
}

export function deactivateUser(
  userId: string,
  reason: string,
  accessToken: string,
) {
  return apiFetch<ManagedUser>(`/users/${userId}/deactivate`, {
    method: "PATCH",
    accessToken,
    body: JSON.stringify({ reason }),
  });
}

export function deleteUser(
  userId: string,
  reason: string,
  accessToken: string,
) {
  return apiFetch<ManagedUser>(`/users/${userId}`, {
    method: "DELETE",
    accessToken,
    body: JSON.stringify({ reason }),
  });
}

export function listBranches(
  accessToken: string,
) {
  return apiFetch<Branch[]>("/branches?status=active", {
    accessToken,
  });
}


export interface CreateBranchInput {
  name: string;
  address?: string;
}

export interface UpdateBranchInput {
  name?: string;
  address?: string;
  orderReadyTimeFormat?: "12H" | "24H";
}

export function createBranch(
  input: CreateBranchInput,
  accessToken: string,
  platformBusinessId?: string | null,
) {
  return apiFetch<Branch>("/branches", {
    method: "POST",
    accessToken,
    ...(platformBusinessId ? { headers: { "X-Platform-Business-Id": platformBusinessId } } : {}),
    body: JSON.stringify(input),
  });
}

export function updateBranch(
  branchId: string,
  input: UpdateBranchInput,
  accessToken: string,
) {
  return apiFetch<Branch>(`/branches/${branchId}`, {
    method: "PATCH",
    accessToken,
    body: JSON.stringify(input),
  });
}

export function activateBranch(
  branchId: string,
  accessToken: string,
) {
  return apiFetch<Branch>(`/branches/${branchId}/activate`, {
    method: "PATCH",
    accessToken,
  });
}

export function deactivateBranch(
  branchId: string,
  accessToken: string,
) {
  return apiFetch<Branch>(`/branches/${branchId}/deactivate`, {
    method: "PATCH",
    accessToken,
  });
}

export function listBranchUsers(
  branchId: string,
  accessToken: string,
) {
  return apiFetch<ManagedUser[]>(`/branches/${branchId}/users`, {
    accessToken,
  });
}

export function assignUserToBranch(
  branchId: string,
  userId: string,
  accessToken: string,
) {
  return apiFetch<ManagedUser>(`/branches/${branchId}/users/${userId}`, {
    method: "POST",
    accessToken,
  });
}

export function removeUserFromBranch(
  branchId: string,
  userId: string,
  accessToken: string,
) {
  return apiFetch<void>(`/branches/${branchId}/users/${userId}`, {
    method: "DELETE",
    accessToken,
  });
}


export type StaffAccessScope = "BUSINESS" | "BRANCH" | "USER";

export interface StaffAccessPolicy {
  id: string;
  businessId: string;
  branchId: string | null;
  userId: string | null;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  isEnabled: boolean;
  branch?: { id: string; name: string } | null;
  user?: { id: string; fullName: string; email: string } | null;
}

export interface StaffAccessOverride {
  id: string;
  userId: string;
  branchId: string | null;
  startsAt: string;
  endsAt: string;
  isAllowed: boolean;
  reason: string;
  user?: { id: string; fullName: string; email: string };
  branch?: { id: string; name: string } | null;
}

export interface StaffAccessData {
  timezone: string;
  schedules: StaffAccessPolicy[];
  overrides: StaffAccessOverride[];
}

export function listStaffAccessPolicies(accessToken: string) {
  return apiFetch<StaffAccessData>("/users/staff-access", { accessToken });
}

export function saveStaffAccessPolicy(
  input: {
    scope: StaffAccessScope;
    branchId?: string;
    userId?: string;
    daysOfWeek: number[];
    startTime: string;
    endTime: string;
    isEnabled: boolean;
  },
  accessToken: string,
) {
  return apiFetch<StaffAccessPolicy>("/users/staff-access", {
    method: "PUT",
    accessToken,
    body: JSON.stringify(input),
  });
}

export function createStaffAccessOverride(
  userId: string,
  input: {
    branchId?: string;
    startsAt: string;
    endsAt: string;
    isAllowed: boolean;
    reason: string;
  },
  accessToken: string,
) {
  return apiFetch<StaffAccessOverride>(`/users/${userId}/access-overrides`, {
    method: "POST",
    accessToken,
    body: JSON.stringify(input),
  });
}

export function revokeStaffAccessOverride(overrideId: string, accessToken: string) {
  return apiFetch<{ id: string; revokedAt: string }>(`/users/access-overrides/${overrideId}/revoke`, {
    method: "PATCH",
    accessToken,
  });
}
