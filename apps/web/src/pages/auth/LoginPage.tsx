import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { AuthenticatedUser, TokenPair } from "@laundry-app/shared";
import { apiFetch } from "../../lib/api-client.js";
import {
  createOfflineAuthorization,
  unlockOfflineAuthorization,
} from "../../lib/offline-authorization.js";
import { useAuthStore } from "../../state/auth-store.js";

export function LoginPage() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const identifierInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  const setSession = useAuthStore((s) => s.setSession);
  const setOfflineSession = useAuthStore((s) => s.setOfflineSession);
  const navigate = useNavigate();

  function clearIdentifier() {
    setIdentifier("");
    if (identifierInputRef.current) identifierInputRef.current.value = "";
  }

  function clearPassword() {
    setPassword("");
    if (passwordInputRef.current) passwordInputRef.current.value = "";
  }

  function clearCredentials() {
    clearIdentifier();
    clearPassword();
  }

  useLayoutEffect(() => () => {
    if (identifierInputRef.current) identifierInputRef.current.value = "";
    if (passwordInputRef.current) passwordInputRef.current.value = "";
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError(null);
    setIsSubmitting(true);

    let submittedIdentifier = identifier.trim().toLowerCase();
    let submittedPassword = password;
    const request = apiFetch<TokenPair & { user: AuthenticatedUser }>(
      "/auth/login",
      {
        method: "POST",
        body: JSON.stringify({
          identifier: submittedIdentifier,
          password: submittedPassword,
        }),
      },
    );
    clearCredentials();

    try {
      const result = await request;
      let offlineMaterial: { encryptionKey: CryptoKey; expiresAt: number } | undefined;
      const onlyBranch = result.user.branches.length === 1 ? result.user.branches[0] : undefined;
      if (onlyBranch && result.user.businessId) {
        try {
          offlineMaterial = await createOfflineAuthorization(
            result.user,
            onlyBranch.id,
            result.accessToken,
            submittedPassword,
          );
        } catch (offlineError) {
          // The exception text may contain request values. Keep only the safe
          // classification useful for local diagnostics.
          console.warn(
            "Offline authorization could not be prepared",
            offlineError instanceof Error ? offlineError.name : "UnknownError",
          );
          setError("Signed in successfully. Offline access could not be prepared on this browser.");
        }
      }
      setSession({ ...result, offlineEncryptionKey: offlineMaterial?.encryptionKey ?? null, offlineExpiresAt: offlineMaterial?.expiresAt ?? null });
      navigate("/dashboard", { replace: true });
    } catch {
      setError("Unable to sign in. Please try again.");
    } finally {
      submittedIdentifier = "";
      submittedPassword = "";
      clearCredentials();
      setIsSubmitting(false);
    }
  }

  async function handleOfflineUnlock() {
    setError(null);
    setIsSubmitting(true);
    let submittedPassword = password;
    clearCredentials();
    try {
      const session = await unlockOfflineAuthorization(submittedPassword);
      setOfflineSession(session);
      navigate("/orders", { replace: true });
    } catch (unlockError) {
      const reason = unlockError instanceof Error
        ? unlockError.message
        : "Offline workspace could not be unlocked.";
      setError(
        `${reason} This check does not delete saved drafts or queued work. Reconnect and sign in online to renew access; the app checks your current account, business, branch, and permissions before syncing.`,
      );
    } finally {
      submittedPassword = "";
      clearCredentials();
      setIsSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-background" />

      <section className="auth-card" aria-labelledby="login-title">
        <div className="auth-brand">
          <img
            src="/brand/laundryangel-logo.jpg"
            alt="Laundry Angel"
            className="auth-logo"
          />

          <div>
            <div className="auth-brand-name">
              Laundry<span>Angel</span>
            </div>
            <div className="auth-brand-tagline">
              Laundry Management System
            </div>
          </div>
        </div>

        <div className="auth-heading">
          <h1 id="login-title">Welcome back</h1>
          <p>Sign in to manage your laundry business.</p>
        </div>

        {error && (
          <div className="auth-error" role="alert">
            {error}
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-field">
            <label htmlFor="login-identifier">Email or username</label>
            <input
              id="login-identifier"
              ref={identifierInputRef}
              name="la-login-identifier"
              type="text"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder="you@example.com or username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </div>

          <div className="auth-field">
            <div className="auth-label-row">
              <label htmlFor="login-password">Password</label>

              <Link
                to="/forgot-password"
                className="auth-forgot"
                onClick={clearCredentials}
              >
                Forgot password?
              </Link>
            </div>

            <input
              id="login-password"
              ref={passwordInputRef}
              name="la-login-secret"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter your password"
              autoComplete="off"
              required
              onInvalid={clearCredentials}
            />
          </div>

          <button
            type="submit"
            className="auth-submit"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Signing in..." : "Sign in"}
          </button>
          <button
            type="button"
            className="auth-submit"
            disabled={isSubmitting}
            onClick={() => void handleOfflineUnlock()}
          >
            Unlock saved workspace offline
          </button>
          <p className="auth-help-text">
            Offline access is allowed only while this page can verify the authorization. After a reload, restart, or uncertain expiry, reconnect and sign in online. This protects your business data. An expired or unverifiable grant does not delete saved drafts or queued work; after sign-in, current account, business, branch, and permissions are checked before any sync.
          </p>
        </form>

        <div className="auth-divider">
          <span>New to Laundry Angel?</span>
        </div>

        <Link
          to="/register-business"
          className="auth-signup"
          onClick={clearCredentials}
        >
          Create your Laundry Angel account
        </Link>

        <p className="auth-footer">
          Secure laundry business management
        </p>
      </section>
    </main>
  );
}
