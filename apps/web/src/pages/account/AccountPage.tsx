import { useLayoutEffect, useRef, useState } from "react";
import type { AuthenticatedUser } from "@laundry-app/shared";
import { useAuthStore } from "../../state/auth-store.js";
import { apiFetch } from "../../lib/api-client.js";

export function AccountPage() {
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const setUser = useAuthStore((state) => state.setUser);

  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const currentPasswordInputRef = useRef<HTMLInputElement>(null);
  const newPasswordInputRef = useRef<HTMLInputElement>(null);
  const confirmPasswordInputRef = useRef<HTMLInputElement>(null);

  function clearPasswordInputs() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    if (currentPasswordInputRef.current) currentPasswordInputRef.current.value = "";
    if (newPasswordInputRef.current) newPasswordInputRef.current.value = "";
    if (confirmPasswordInputRef.current) confirmPasswordInputRef.current.value = "";
  }

  useLayoutEffect(() => {
    clearPasswordInputs();
  }, [user?.id]);

  useLayoutEffect(() => () => {
    if (currentPasswordInputRef.current) currentPasswordInputRef.current.value = "";
    if (newPasswordInputRef.current) newPasswordInputRef.current.value = "";
    if (confirmPasswordInputRef.current) confirmPasswordInputRef.current.value = "";
  }, []);

  if (!user) return null;

  async function saveProfile() {
    if (!accessToken) return;
    try {
      const updated = await apiFetch<AuthenticatedUser>("/auth/account", {
        method: "PATCH",
        accessToken,
        body: JSON.stringify({ fullName: fullName.trim() }),
      });
      setUser(updated);
      setMessage("Profile updated successfully.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update profile.");
    }
  }

  async function changePassword() {
    if (!accessToken) {
      clearPasswordInputs();
      setMessage("Please sign in again to change your password.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage("New passwords do not match.");
      clearPasswordInputs();
      return;
    }

    const request = apiFetch<{ message: string }>("/auth/change-password", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    clearPasswordInputs();

    try {
      await request;
      setMessage("Password changed successfully. Other active sessions have been signed out.");
    } catch {
      setMessage("Unable to change password. Please try again.");
    } finally {
      clearPasswordInputs();
    }
  }

  return (
    <section className="page-card">
      <h1>My Account</h1>
      <p>Manage your personal account details and password.</p>

      {message ? <div role="status" style={{ margin: "16px 0", padding: 12, borderRadius: 8, background: "#f3f4f6" }}>{message}</div> : null}

      <div style={{ display: "grid", gap: 24, maxWidth: 700 }}>
        <div>
          <h2>Profile</h2>
          <label style={{ display: "grid", gap: 6 }}>
            Full name
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={160} />
          </label>
          <p><strong>Email:</strong> {user.email}</p>
          <p><strong>Username:</strong> {user.username || "Not configured"}</p>
          <p><strong>Role:</strong> {user.role}</p>
          <p style={{ fontSize: 13 }}>Role and permissions are controlled by business management.</p>
          <button type="button" onClick={() => void saveProfile()}>Save profile</button>
        </div>

        <div>
          <h2>Change password</h2>
          <div style={{ display: "grid", gap: 12 }}>
            <input ref={currentPasswordInputRef} name="currentPassword" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" autoComplete="current-password" onInvalid={clearPasswordInputs} />
            <input ref={newPasswordInputRef} name="newPassword" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password" minLength={8} autoComplete="new-password" onInvalid={clearPasswordInputs} />
            <input ref={confirmPasswordInputRef} name="confirmPassword" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Confirm new password" minLength={8} autoComplete="new-password" onInvalid={clearPasswordInputs} />
            <button type="button" onClick={() => void changePassword()}>Change password</button>
          </div>
        </div>
      </div>
    </section>
  );
}
