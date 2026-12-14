import { useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../lib/api-client.js";
import {
  activateUser,
  createUser,
  deactivateUser,
  listBranches,
  listUsers,
  updateUser,
  deleteUser,
  type ManagedUser,
  type CreateUserInput,
  type UpdateUserInput,
} from "../../lib/users-api.js";
import { hasPermission } from "../../lib/permissions.js";
import { useAuthStore } from "../../state/auth-store.js";
import { getStaffAccessPolicy, updateStaffAccessPolicy, type StaffAccessPolicyUpdate } from "../../lib/staff-access-api.js";

type StaffAccessDraft = Omit<StaffAccessPolicyUpdate, "staff"> & {
  staff: Array<StaffAccessPolicyUpdate["staff"][number]>;
};

function toDateTimeLocal(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

const EMPTY_FORM = {
  fullName: "",
  phone: "",
  email: "",
  username: "",
  password: "",
  role: "",
  branchIds: [] as string[],
};



export function UsersPage() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const currentUser = useAuthStore((state) => state.user);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const queryClient = useQueryClient();

  const isOwner = currentUser?.securityRole === "BUSINESS_OWNER";
  const canView = hasPermission(currentUser, "users.view");
  const canCreate = hasPermission(currentUser, "users.create");
  const canUpdate = hasPermission(currentUser, "users.update");
  const canDelete = hasPermission(currentUser, "users.delete");
  const canManageAccess = hasPermission(currentUser, "users.manage_permissions");

  const [search, setSearch] = useState("");
  const [status, setStatus] =
    useState<"active" | "inactive" | "all">("active");
  const [role, setRole] = useState("");
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [accessDraft, setAccessDraft] = useState<StaffAccessDraft | null>(null);
  const [accessMessage, setAccessMessage] = useState<string | null>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    setForm((current) => ({ ...current, password: "" }));
    if (passwordInputRef.current) passwordInputRef.current.value = "";
  }, [currentUser?.id]);

  useLayoutEffect(() => () => {
    if (passwordInputRef.current) passwordInputRef.current.value = "";
  }, []);

  const usersQuery = useQuery({
    queryKey: ["users", { search, status, role }],
    enabled: canView,
    queryFn: () =>
      listUsers({
        accessToken: accessToken ?? "",
        search: search || undefined,
        status,
        role: role || undefined,
      }),
  });

  const branchesQuery = useQuery({
    queryKey: ["branches", "active"],
    enabled: isOwner,
    queryFn: () => listBranches(accessToken ?? ""),
  });

  const staffAccessQuery = useQuery({
    queryKey: ["staff-access", currentUser?.businessId, activeBranchId],
    enabled: canManageAccess && Boolean(accessToken && activeBranchId),
    queryFn: () => getStaffAccessPolicy(accessToken ?? "", activeBranchId ?? ""),
  });

  useLayoutEffect(() => {
    const policy = staffAccessQuery.data;
    if (!policy) return;
    setAccessDraft({
      business: {
        enabled: policy.business.staffAccessWindowEnabled,
        startTime: policy.business.staffAccessStartTime,
        endTime: policy.business.staffAccessEndTime,
      },
      branch: {
        enabled: policy.branch.staffAccessWindowEnabled,
        startTime: policy.branch.staffAccessStartTime,
        endTime: policy.branch.staffAccessEndTime,
      },
      staff: policy.staff.map((person) => ({
        userId: person.id,
        enabled: person.staffAccessWindowEnabled,
        startTime: person.staffAccessStartTime,
        endTime: person.staffAccessEndTime,
        blockedUntil: toDateTimeLocal(person.staffAccessBlockedUntil),
      })),
    });
  }, [staffAccessQuery.data]);

  const staffAccessMutation = useMutation({
    mutationFn: (draft: StaffAccessDraft) => updateStaffAccessPolicy({
      ...draft,
      staff: draft.staff.map((person) => ({
        ...person,
        blockedUntil: person.blockedUntil
          ? new Date(person.blockedUntil).toISOString()
          : null,
      })),
    }, accessToken ?? "", activeBranchId ?? ""),
    onSuccess: () => {
      setAccessMessage("Staff access windows saved successfully.");
      queryClient.invalidateQueries({ queryKey: ["staff-access"] });
    },
    onError: (error) => {
      setAccessMessage(error instanceof ApiError
        ? error.message
        : "Unable to save staff access windows. Please try again.");
    },
  });

  const createMutation = useMutation({
    mutationFn: (input: CreateUserInput) => createUser(input, accessToken ?? ""),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      closeForm();
    },
    onError: () => {
      setForm((current) => ({ ...current, password: "" }));
      if (passwordInputRef.current) passwordInputRef.current.value = "";
      setFormError("Unable to create user. Please try again.");
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ userId, input }: { userId: string; input: UpdateUserInput }) =>
      updateUser(userId, input, accessToken ?? ""),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      closeForm();
    },
    onError: () => {
      setForm((current) => ({ ...current, password: "" }));
      if (passwordInputRef.current) passwordInputRef.current.value = "";
      setFormError("Unable to update user. Please try again.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (input: { id: string; reason: string }) =>
      deleteUser(input.id, input.reason, accessToken ?? ""),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (error) => {
      setFormError(
        error instanceof ApiError
          ? error.message
          : "Unable to delete user. Please try again.",
      );
    },
  });

  const statusMutation = useMutation({
    mutationFn: (input: {
      id: string;
      isActive: boolean;
      reason?: string;
    }) =>
      input.isActive
        ? activateUser(input.id, accessToken ?? "")
        : deactivateUser(
            input.id,
            input.reason ?? "",
            accessToken ?? "",
          ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
  });

  function openCreate() {
    setEditingUser(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  }

  function openEdit(user: ManagedUser) {
    setEditingUser(user);
    setForm({
      fullName: user.fullName,
      phone: user.phone ?? "",
      email: user.email,
      username: user.username ?? "",
      password: "",
      role: user.role,
      branchIds: user.branches.map((branch) => branch.id),
    });
    setFormError(null);
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingUser(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  }

  function toggleBranch(branchId: string) {
    setForm((current) => ({
      ...current,
      branchIds: current.branchIds.includes(branchId)
        ? current.branchIds.filter((id) => id !== branchId)
        : [...current.branchIds, branchId],
    }));
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (!form.fullName.trim()) {
      setFormError("Full name is required.");
      return;
    }

    if (!form.email.trim()) {
      setFormError("Email is required.");
      return;
    }

    if (!editingUser && !form.password) {
      setFormError("Password is required for a new user.");
      return;
    }

    if (form.password && form.password.length < 8) {
      setFormError("Password must be at least 8 characters.");
      setForm((current) => ({ ...current, password: "" }));
      if (passwordInputRef.current) passwordInputRef.current.value = "";
      return;
    }

    if (editingUser) {
      const input: UpdateUserInput = {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        username: form.username.trim() || null,
        password: form.password || undefined,
        role: form.role.trim(),
        branchIds: form.branchIds,
      };
      updateMutation.mutate({ userId: editingUser.id, input });
    } else {
      const input: CreateUserInput = {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        username: form.username.trim() || undefined,
        password: form.password,
        role: form.role.trim(),
        branchIds: form.branchIds,
      };
      createMutation.mutate(input);
    }
    setForm((current) => ({ ...current, password: "" }));
  }

  const users = usersQuery.data ?? [];
  const branches = branchesQuery.data ?? [];
  const isSaving =
    createMutation.isPending || updateMutation.isPending;

  if (!canView) {
    return (
      <main>
        <h1>Users</h1>
        <p>You do not have permission to view business users.</p>
      </main>
    );
  }

  return (
    <main>
      <h1>Users</h1>

      {canManageAccess && (
        <section aria-label="Staff access windows">
          <h2>Staff access windows</h2>
          {!activeBranchId && <p>Select an active branch to manage its staff access windows.</p>}
          {staffAccessQuery.isLoading && <p>Loading staff access settings…</p>}
          {staffAccessQuery.isError && (
            <p role="alert">Unable to load staff access settings. Select an active branch and try again.</p>
          )}
          {accessDraft && staffAccessQuery.data && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setAccessMessage(null);
                staffAccessMutation.mutate(accessDraft);
              }}
            >
              <p>
                Default and override times use {staffAccessQuery.data.business.timezone}.
                Time inputs follow the device/browser 12-hour or 24-hour clock setting: 12-hour displays include AM/PM, while 24-hour displays do not. Values are stored consistently as 24-hour HH:mm times.
                Staff are signed out when their permitted window closes. For example, set the business window to 08:00–20:00, then extend an individual staff member to 08:00–21:00 or 08:00–22:00. An earlier end time than the start time is also supported for overnight windows.
              </p>
              <fieldset>
                <legend>Business default — all branches</legend>
                <label>
                  <input
                    type="checkbox"
                    checked={accessDraft.business.enabled}
                    onChange={(event) => setAccessDraft((current) => current ? ({
                      ...current,
                      business: { ...current.business, enabled: event.target.checked },
                    }) : current)}
                  />
                  Enforce default staff access hours
                </label>
                <label>
                  Access starts
                  <input
                    type="time"
                    value={accessDraft.business.startTime}
                    onChange={(event) => setAccessDraft((current) => current ? ({
                      ...current,
                      business: { ...current.business, startTime: event.target.value },
                    }) : current)}
                    required
                  />
                </label>
                <label>
                  Access ends
                  <input
                    type="time"
                    value={accessDraft.business.endTime}
                    onChange={(event) => setAccessDraft((current) => current ? ({
                      ...current,
                      business: { ...current.business, endTime: event.target.value },
                    }) : current)}
                    required
                  />
                </label>
              </fieldset>

              <fieldset>
                <legend>{staffAccessQuery.data.branch.name} override</legend>
                <label>
                  Branch policy
                  <select
                    value={accessDraft.branch.enabled === null ? "inherit" : accessDraft.branch.enabled ? "custom" : "unrestricted"}
                    onChange={(event) => setAccessDraft((current) => {
                      if (!current) return current;
                      const mode = event.target.value;
                      return {
                        ...current,
                        branch: mode === "inherit"
                          ? { enabled: null, startTime: null, endTime: null }
                          : mode === "unrestricted"
                            ? { enabled: false, startTime: null, endTime: null }
                            : {
                                enabled: true,
                                startTime: current.branch.startTime ?? current.business.startTime,
                                endTime: current.branch.endTime ?? current.business.endTime,
                              },
                      };
                    })}
                  >
                    <option value="inherit">Use business default</option>
                    <option value="custom">Set branch hours</option>
                    <option value="unrestricted">No branch restriction</option>
                  </select>
                </label>
                {accessDraft.branch.enabled === true && (
                  <>
                    <label>
                      Branch access starts
                      <input
                        type="time"
                        value={accessDraft.branch.startTime ?? accessDraft.business.startTime}
                        onChange={(event) => setAccessDraft((current) => current ? ({
                          ...current,
                          branch: { ...current.branch, startTime: event.target.value },
                        }) : current)}
                        required
                      />
                    </label>
                    <label>
                      Branch access ends
                      <input
                        type="time"
                        value={accessDraft.branch.endTime ?? accessDraft.business.endTime}
                        onChange={(event) => setAccessDraft((current) => current ? ({
                          ...current,
                          branch: { ...current.branch, endTime: event.target.value },
                        }) : current)}
                        required
                      />
                    </label>
                  </>
                )}
              </fieldset>

              <h3>Individual staff overrides</h3>
              <p>Custom hours override the branch and business defaults. A temporary block prevents login until the specified release time.</p>
              <div className="staff-access-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Staff member</th>
                      <th>Access policy</th>
                      <th>Starts</th>
                      <th>Ends</th>
                      <th>Blocked until</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accessDraft.staff.map((person) => {
                      const profile = staffAccessQuery.data.staff.find((item) => item.id === person.userId);
                      return (
                        <tr key={person.userId}>
                          <td>{profile?.fullName ?? profile?.email ?? person.userId}</td>
                          <td>
                            <select
                              aria-label={`Access policy for ${profile?.fullName ?? person.userId}`}
                              value={person.enabled === null ? "inherit" : person.enabled ? "custom" : "unrestricted"}
                              onChange={(event) => setAccessDraft((current) => current ? ({
                                ...current,
                                staff: current.staff.map((entry) => entry.userId === person.userId
                                  ? event.target.value === "inherit"
                                    ? { ...entry, enabled: null, startTime: null, endTime: null }
                                    : event.target.value === "unrestricted"
                                      ? { ...entry, enabled: false, startTime: null, endTime: null }
                                      : {
                                          ...entry,
                                          enabled: true,
                                          startTime: entry.startTime ?? current.business.startTime,
                                          endTime: entry.endTime ?? current.business.endTime,
                                        }
                                  : entry),
                              }) : current)}
                            >
                              <option value="inherit">Use branch/business</option>
                              <option value="custom">Custom hours</option>
                              <option value="unrestricted">No restriction</option>
                            </select>
                          </td>
                          <td>
                            <input
                              aria-label={`Access starts for ${profile?.fullName ?? person.userId}`}
                              type="time"
                              disabled={person.enabled !== true}
                              value={person.startTime ?? accessDraft.business.startTime}
                              onChange={(event) => setAccessDraft((current) => current ? ({
                                ...current,
                                staff: current.staff.map((entry) => entry.userId === person.userId ? { ...entry, startTime: event.target.value } : entry),
                              }) : current)}
                            />
                          </td>
                          <td>
                            <input
                              aria-label={`Access ends for ${profile?.fullName ?? person.userId}`}
                              type="time"
                              disabled={person.enabled !== true}
                              value={person.endTime ?? accessDraft.business.endTime}
                              onChange={(event) => setAccessDraft((current) => current ? ({
                                ...current,
                                staff: current.staff.map((entry) => entry.userId === person.userId ? { ...entry, endTime: event.target.value } : entry),
                              }) : current)}
                            />
                          </td>
                          <td>
                            <input
                              aria-label={`Blocked until for ${profile?.fullName ?? person.userId}`}
                              type="datetime-local"
                              value={person.blockedUntil ?? ""}
                              onChange={(event) => setAccessDraft((current) => current ? ({
                                ...current,
                                staff: current.staff.map((entry) => entry.userId === person.userId ? { ...entry, blockedUntil: event.target.value || null } : entry),
                              }) : current)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <button type="submit" disabled={staffAccessMutation.isPending}>
                {staffAccessMutation.isPending ? "Saving access windows…" : "Save staff access windows"}
              </button>
              {accessMessage && <p role="status">{accessMessage}</p>}
            </form>
          )}
        </section>
      )}

      <section aria-label="User filters">
        <input
          type="search"
          placeholder="Search users"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />

        <select
          aria-label="Filter users by status"
          value={status}
          onChange={(event) =>
            setStatus(
              event.target.value as "active" | "inactive" | "all",
            )
          }
        >
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="all">All</option>
        </select>

        <input
          type="search"
          aria-label="Filter users by role"
          placeholder="Filter by role"
          value={role}
          onChange={(event) => setRole(event.target.value)}
        />

        {canCreate ? (
          <button type="button" onClick={openCreate}>
            New user
          </button>
        ) : null}
      </section>

      {usersQuery.isLoading && <p>Loading users...</p>}

      {usersQuery.isError && (
        <p role="alert">
          {usersQuery.error instanceof ApiError
            ? usersQuery.error.message
            : "Failed to load users. Please try again."}
        </p>
      )}

      {usersQuery.isSuccess && users.length === 0 && (
        <p>
          {search
            ? "No users match your search."
            : "No users found."}
        </p>
      )}

      {users.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Phone</th>
              <th>Username</th>
              <th>Role</th>
              <th>Branches</th>
              <th>Status</th>
              {canUpdate || canDelete ? <th aria-label="Actions" /> : null}
            </tr>
          </thead>

          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td>
                  {canUpdate ? (
                    <button
                      type="button"
                      onClick={() => openEdit(user)}
                    >
                      {user.fullName}
                    </button>
                  ) : (
                    user.fullName
                  )}
                </td>

                <td>{user.email}</td>

                <td>{user.phone || "—"}</td>

                <td>{user.username || "—"}</td>

                <td>{user.role}</td>

                <td>
                  {user.branches.length > 0
                    ? user.branches.map((branch) => branch.name).join(", ")
                    : "No branches assigned"}
                </td>

                <td>{user.isActive ? "Active" : "Inactive"}</td>

                {canUpdate || canDelete ? (
                  <td>
                    {canUpdate ? (
                      <button
                        type="button"
                        disabled={
                          user.id === currentUser?.id ||
                          statusMutation.isPending
                        }
                        onClick={() => {
                          if (!user.isActive) {
                            statusMutation.mutate({
                              id: user.id,
                              isActive: true,
                            });
                            return;
                          }

                          const reason = window.prompt(
                            `Reason for deactivating ${user.fullName}:`,
                          );
                          if (reason === null) {
                            return;
                          }

                          const normalizedReason = reason.trim();
                          if (!normalizedReason) {
                            setFormError(
                              "A reason is required for this sensitive action.",
                            );
                            return;
                          }

                          setFormError(null);
                          statusMutation.mutate({
                            id: user.id,
                            isActive: false,
                            reason: normalizedReason,
                          });
                        }}
                      >
                        {user.isActive ? "Deactivate" : "Activate"}
                      </button>
                    ) : null}

                    {canDelete && user.id !== currentUser?.id ? (
                      <button
                        type="button"
                        disabled={deleteMutation.isPending}
                        onClick={() => {
                          const confirmed = window.confirm(
                            `Delete ${user.fullName}? This will deactivate the account and preserve its history.`,
                          );
                          if (!confirmed) {
                            return;
                          }

                          const reason = window.prompt(
                            `Reason for deleting ${user.fullName}:`,
                          );
                          if (reason === null) {
                            return;
                          }

                          const normalizedReason = reason.trim();
                          if (!normalizedReason) {
                            setFormError(
                              "A reason is required for this sensitive action.",
                            );
                            return;
                          }

                          setFormError(null);
                          deleteMutation.mutate({
                            id: user.id,
                            reason: normalizedReason,
                          });
                        }}
                      >
                        Delete
                      </button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {formOpen && (editingUser ? canUpdate : canCreate) ? (
        <section aria-label={editingUser ? "Edit user" : "New user"}>
          <h2>{editingUser ? "Edit User" : "New User"}</h2>

          <form onSubmit={submit}>
            <div>
              <label htmlFor="user-full-name">Full name</label>
              <input
                id="user-full-name"
                value={form.fullName}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    fullName: event.target.value,
                  }))
                }
              />
            </div>

            <div>
              <label htmlFor="user-email">Email</label>
              <input
                id="user-email"
                type="email"
                value={form.email}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    email: event.target.value,
                  }))
                }
              />
            </div>

            <div>
              <label htmlFor="user-phone">Phone number</label>
              <input
                id="user-phone"
                type="tel"
                autoComplete="tel"
                value={form.phone}
                onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))}
                placeholder="Optional"
                maxLength={20}
                pattern="\\+?[0-9()\\-\\s]{7,20}"
                title="Enter 7 to 15 digits; spaces, parentheses, dashes and a leading + are allowed."
              />
            </div>

            <div>
              <label htmlFor="user-username">Username</label>
              <input
                id="user-username"
                type="text"
                value={form.username}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    username: event.target.value,
                  }))
                }
                placeholder="Optional username"
                minLength={3}
                maxLength={50}
                autoComplete="username"
              />
              <small>
                Optional. Use letters, numbers, periods, underscores, or hyphens.
              </small>
            </div>

            <div>
              <label htmlFor="user-password">Password</label>
              <input
                id="user-password"
                ref={passwordInputRef}
                name="newPassword"
                type="password"
                autoComplete="new-password"
                value={form.password}
                minLength={8}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    password: event.target.value,
                  }))
                }
                placeholder={
                  editingUser
                    ? "Leave blank to keep the current password"
                    : "Minimum 8 characters"
                }
              />
            </div>

            <div>
              <label htmlFor="user-role">
              Role
              <input
                id="user-role"
                value={form.role}
                maxLength={120}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    role: event.target.value,
                  }))
                }
                placeholder="e.g. Accountant, Cashier, Laundry Supervisor"
              />
            </label>
            </div>

            <fieldset>
              <legend>Branches</legend>

              {branchesQuery.isLoading && <p>Loading branches...</p>}

              {branches.length === 0 && branchesQuery.isSuccess && (
                <p>No active branches available.</p>
              )}

              {branches.map((branch) => (
                <label key={branch.id}>
                  <input
                    type="checkbox"
                    checked={form.branchIds.includes(branch.id)}
                    onChange={() => toggleBranch(branch.id)}
                  />
                  {branch.name}
                </label>
              ))}
            </fieldset>

            {formError ? <p role="alert">{formError}</p> : null}

            <button type="submit" disabled={isSaving}>
              {isSaving
                ? "Saving..."
                : editingUser
                  ? "Save changes"
                  : "Create user"}
            </button>

            <button type="button" onClick={closeForm}>
              Cancel
            </button>
          </form>
        </section>
      ) : null}
    </main>
  );
}
