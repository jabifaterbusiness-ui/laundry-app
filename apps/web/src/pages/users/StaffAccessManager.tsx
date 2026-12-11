import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createStaffAccessOverride,
  listStaffAccessPolicies,
  revokeStaffAccessOverride,
  saveStaffAccessPolicy,
  type ManagedUser,
  type Branch,
  type StaffAccessScope,
} from "../../lib/users-api.js";

const DAYS = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

type Props = {
  accessToken: string;
  users: ManagedUser[];
  branches: Branch[];
};

export function StaffAccessManager({ accessToken, users, branches }: Props) {
  const queryClient = useQueryClient();
  const policiesQuery = useQuery({
    queryKey: ["staff-access"],
    queryFn: () => listStaffAccessPolicies(accessToken),
  });
  const [scope, setScope] = useState<StaffAccessScope>("BUSINESS");
  const [branchId, setBranchId] = useState("");
  const [userId, setUserId] = useState("");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("20:00");
  const [isEnabled, setIsEnabled] = useState(true);
  const [editingId, setEditingId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [overrideUserId, setOverrideUserId] = useState("");
  const [overrideBranchId, setOverrideBranchId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [isAllowed, setIsAllowed] = useState(false);
  const [reason, setReason] = useState("");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["staff-access"] });
  const saveMutation = useMutation({
    mutationFn: () => saveStaffAccessPolicy({
      scope,
      ...(scope === "BRANCH" || (scope === "USER" && branchId) ? { branchId } : {}),
      ...(scope === "USER" ? { userId } : {}),
      daysOfWeek,
      startTime,
      endTime,
      isEnabled,
    }, accessToken),
    onSuccess: () => {
      setMessage("Staff access schedule saved.");
      setError(null);
      setEditingId("");
      void refresh();
    },
    onError: () => setError("Unable to save the staff access schedule. Check the selected branch/user and try again."),
  });
  const overrideMutation = useMutation({
    mutationFn: () => createStaffAccessOverride(overrideUserId, {
      ...(overrideBranchId ? { branchId: overrideBranchId } : {}),
      startsAt,
      endsAt,
      isAllowed,
      reason,
    }, accessToken),
    onSuccess: () => {
      setMessage(isAllowed ? "Temporary access grant scheduled." : "Temporary staff access block scheduled.");
      setError(null);
      setStartsAt("");
      setEndsAt("");
      setReason("");
      void refresh();
    },
    onError: () => setError("Unable to save the temporary access override."),
  });
  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeStaffAccessOverride(id, accessToken),
    onSuccess: () => {
      setMessage("Temporary access override revoked.");
      setError(null);
      void refresh();
    },
    onError: () => setError("Unable to revoke the temporary access override."),
  });

  function loadPolicy(id: string) {
    setEditingId(id);
    const policy = policiesQuery.data?.schedules.find((item) => item.id === id);
    if (!policy) return;
    setScope(policy.userId ? "USER" : policy.branchId ? "BRANCH" : "BUSINESS");
    setBranchId(policy.branchId ?? "");
    setUserId(policy.userId ?? "");
    setDaysOfWeek(policy.daysOfWeek);
    setStartTime(policy.startTime);
    setEndTime(policy.endTime);
    setIsEnabled(policy.isEnabled);
    setMessage(null);
    setError(null);
  }

  function resetPolicy() {
    setEditingId("");
    setScope("BUSINESS");
    setBranchId("");
    setUserId("");
    setDaysOfWeek([0, 1, 2, 3, 4, 5, 6]);
    setStartTime("08:00");
    setEndTime("20:00");
    setIsEnabled(true);
  }

  function toggleDay(day: number) {
    setDaysOfWeek((current) =>
      current.includes(day) ? current.filter((item) => item !== day) : [...current, day].sort(),
    );
  }

  function submitSchedule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);
    if (!daysOfWeek.length || startTime === endTime) {
      setError("Choose at least one day and different start/end times.");
      return;
    }
    if (scope === "BRANCH" && !branchId) {
      setError("Select a branch for this schedule.");
      return;
    }
    if (scope === "USER" && !userId) {
      setError("Select a staff member for this schedule.");
      return;
    }
    saveMutation.mutate();
  }

  function submitOverride(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);
    if (!overrideUserId || !startsAt || !endsAt || !reason.trim()) {
      setError("Select a staff member, start/end date and time, and provide a reason.");
      return;
    }
    if (new Date(endsAt) <= new Date(startsAt)) {
      setError("The end date and time must be after the start.");
      return;
    }
    overrideMutation.mutate();
  }

  const schedules = policiesQuery.data?.schedules ?? [];
  const overrides = policiesQuery.data?.overrides ?? [];

  return (
    <section aria-label="Staff access scheduling">
      <h2>Staff access hours and scheduled logout</h2>
      <p>Set the business default, branch hours, or individual staff hours. More specific settings override broader settings. All times use the business timezone ({policiesQuery.data?.timezone ?? "loading"}); overnight windows and daylight-saving changes are supported. Business owner accounts retain access for emergency management.</p>

      {policiesQuery.isLoading ? <p>Loading staff access settings...</p> : null}
      {policiesQuery.isError ? <p role="alert">Unable to load staff access settings.</p> : null}

      {schedules.length > 0 ? (
        <div>
          <label htmlFor="staff-access-existing">Existing schedules</label>
          <select id="staff-access-existing" value={editingId} onChange={(event) => event.target.value ? loadPolicy(event.target.value) : resetPolicy()}>
            <option value="">Create a new schedule...</option>
            {schedules.map((policy) => (
              <option key={policy.id} value={policy.id}>
                {policy.user?.fullName ? `Staff: ${policy.user.fullName}` : policy.branch?.name ? `Branch: ${policy.branch.name}` : "Business default"} — {policy.startTime}–{policy.endTime} {policy.isEnabled ? "" : "(disabled)"}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <form onSubmit={submitSchedule}>
        <fieldset>
          <legend>Recurring access schedule</legend>
          <label htmlFor="staff-access-scope">Apply to</label>
          <select id="staff-access-scope" value={scope} onChange={(event) => { setScope(event.target.value as StaffAccessScope); setEditingId(""); }}>
            <option value="BUSINESS">All staff — business default</option>
            <option value="BRANCH">One branch</option>
            <option value="USER">Individual staff member</option>
          </select>

          {scope === "BRANCH" || (scope === "USER" && branches.length > 0) ? (
            <div>
              <label htmlFor="staff-access-branch">Branch {scope === "USER" ? "(optional)" : ""}</label>
              <select id="staff-access-branch" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                <option value="">{scope === "USER" ? "All assigned branches" : "Select a branch"}</option>
                {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </select>
            </div>
          ) : null}

          {scope === "USER" ? (
            <div>
              <label htmlFor="staff-access-user">Staff member</label>
              <select id="staff-access-user" value={userId} onChange={(event) => setUserId(event.target.value)}>
                <option value="">Select staff member</option>
                {users.map((user) => <option key={user.id} value={user.id}>{user.fullName} ({user.email})</option>)}
              </select>
            </div>
          ) : null}

          <div>
            <span>Days of the week</span>
            <div>
              {DAYS.map((day) => (
                <label key={day.value}>
                  <input type="checkbox" checked={daysOfWeek.includes(day.value)} onChange={() => toggleDay(day.value)} />
                  {day.label}
                </label>
              ))}
            </div>
          </div>

          <label htmlFor="staff-access-start">Access starts</label>
          <input id="staff-access-start" type="time" required value={startTime} onChange={(event) => setStartTime(event.target.value)} />
          <label htmlFor="staff-access-end">Access ends / scheduled logout</label>
          <input id="staff-access-end" type="time" required value={endTime} onChange={(event) => setEndTime(event.target.value)} />
          <label>
            <input type="checkbox" checked={isEnabled} onChange={(event) => setIsEnabled(event.target.checked)} />
            Enforce this schedule
          </label>
          <button type="submit" disabled={saveMutation.isPending}>{saveMutation.isPending ? "Saving..." : "Save access schedule"}</button>
          {editingId ? <button type="button" onClick={resetPolicy}>New schedule</button> : null}
        </fieldset>
      </form>

      <form onSubmit={submitOverride}>
        <fieldset>
          <legend>Temporary staff access / lockout</legend>
          <p>Enter dates and times in the business timezone shown above, not your device timezone ({policiesQuery.data?.timezone ?? "loading"}).</p>
          <p>Use this for a temporary suspension or a temporary access grant, such as restoring Peter's access at 08:00 after a three-day suspension.</p>
          <label htmlFor="staff-override-user">Staff member</label>
          <select id="staff-override-user" value={overrideUserId} onChange={(event) => setOverrideUserId(event.target.value)}>
            <option value="">Select staff member</option>
            {users.map((user) => <option key={user.id} value={user.id}>{user.fullName}</option>)}
          </select>
          <label htmlFor="staff-override-branch">Branch (optional)</label>
          <select id="staff-override-branch" value={overrideBranchId} onChange={(event) => setOverrideBranchId(event.target.value)}>
            <option value="">All assigned branches</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
          <label htmlFor="staff-override-start">Starts (business local time)</label>
          <input id="staff-override-start" type="datetime-local" required value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
          <label htmlFor="staff-override-end">Ends / restore time (business local time)</label>
          <input id="staff-override-end" type="datetime-local" required value={endsAt} onChange={(event) => setEndsAt(event.target.value)} />
          <label>
            <input type="checkbox" checked={isAllowed} onChange={(event) => setIsAllowed(event.target.checked)} />
            Grant access during this period (leave unchecked to block access)
          </label>
          <label htmlFor="staff-override-reason">Reason</label>
          <input id="staff-override-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} required />
          <button type="submit" disabled={overrideMutation.isPending}>{overrideMutation.isPending ? "Saving..." : "Schedule temporary change"}</button>
        </fieldset>
      </form>

      {overrides.length > 0 ? (
        <div>
          <h3>Active temporary changes</h3>
          <ul>
            {overrides.map((override) => (
              <li key={override.id}>
                {override.user?.fullName ?? "Staff"} — {override.isAllowed ? "temporary access grant" : "temporary lockout"} — {new Intl.DateTimeFormat(undefined, { timeZone: policiesQuery.data?.timezone ?? "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }).format(new Date(override.startsAt))} to {new Intl.DateTimeFormat(undefined, { timeZone: policiesQuery.data?.timezone ?? "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }).format(new Date(override.endsAt))} — {override.reason}
                <button type="button" disabled={revokeMutation.isPending} onClick={() => revokeMutation.mutate(override.id)}>Revoke</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {message ? <p role="status">{message}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
