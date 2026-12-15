import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { AuthenticatedUser } from "@laundry-app/shared";

interface AuthState {
  user: AuthenticatedUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  // The server re-validates the selected branch against the database.
  activeBranchId: string | null;
  sensitiveAuthorization: string | null;
  sensitiveAuthorizationExpiresAt: string | null;
  sensitiveAuthorizationInactivityTimeoutMs: number | null;
  offlineMode: boolean;
  offlineExpiresAt: number | null;
  offlineEncryptionKey: CryptoKey | null;
  setSession: (session: {
    user: AuthenticatedUser;
    accessToken: string;
    refreshToken: string;
    offlineEncryptionKey?: CryptoKey | null;
    offlineExpiresAt?: number | null;
  }) => void;
  setOfflineSession: (session: {
    user: AuthenticatedUser;
    branchId: string;
    encryptionKey: CryptoKey;
    expiresAt: number;
  }) => void;
  setTokens: (tokens: {
    accessToken: string;
    refreshToken: string;
  }) => void;
  setUser: (user: AuthenticatedUser) => void;
  setActiveBranch: (branchId: string | null) => void;
  setSensitiveAuthorization: (authorization: {
    token: string;
    expiresAt: string;
    inactivityTimeoutMs?: number;
  }) => void;
  clearSensitiveAuthorization: () => void;
  clearSession: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      accessToken: null,
      refreshToken: null,
      activeBranchId: null,
      sensitiveAuthorization: null,
      sensitiveAuthorizationExpiresAt: null,
      sensitiveAuthorizationInactivityTimeoutMs: null,
      offlineMode: false,
      offlineExpiresAt: null,
      offlineEncryptionKey: null,

      setUser: (user) => set({ user }),

      setTokens: ({ accessToken, refreshToken }) =>
        set({ accessToken, refreshToken }),

      setSession: ({
        user,
        accessToken,
        refreshToken,
        offlineEncryptionKey = null,
        offlineExpiresAt = null,
      }) =>
        set({
          user,
          accessToken,
          refreshToken,
          activeBranchId:
            user.branches.length === 1 ? user.branches[0]?.id ?? null : null,
          sensitiveAuthorization: null,
          sensitiveAuthorizationExpiresAt: null,
          sensitiveAuthorizationInactivityTimeoutMs: null,
          offlineMode: false,
          offlineExpiresAt,
          offlineEncryptionKey,
        }),

      setOfflineSession: ({ user, branchId, encryptionKey, expiresAt }) =>
        set({
          user,
          accessToken: null,
          refreshToken: null,
          activeBranchId: branchId,
          sensitiveAuthorization: null,
          sensitiveAuthorizationExpiresAt: null,
          sensitiveAuthorizationInactivityTimeoutMs: null,
          offlineMode: true,
          offlineExpiresAt: expiresAt,
          offlineEncryptionKey: encryptionKey,
        }),

      setActiveBranch: (branchId) =>
        set((state) =>
          state.offlineMode ? {} : { activeBranchId: branchId },
        ),

      setSensitiveAuthorization: ({
        token,
        expiresAt,
        inactivityTimeoutMs,
      }) =>
        set({
          sensitiveAuthorization: token,
          sensitiveAuthorizationExpiresAt: expiresAt,
          sensitiveAuthorizationInactivityTimeoutMs:
            inactivityTimeoutMs ?? 3 * 60 * 1000,
        }),

      clearSensitiveAuthorization: () =>
        set({
          sensitiveAuthorization: null,
          sensitiveAuthorizationExpiresAt: null,
          sensitiveAuthorizationInactivityTimeoutMs: null,
        }),

      clearSession: () =>
        set({
          user: null,
          accessToken: null,
          refreshToken: null,
          activeBranchId: null,
          sensitiveAuthorization: null,
          sensitiveAuthorizationExpiresAt: null,
          sensitiveAuthorizationInactivityTimeoutMs: null,
          offlineMode: false,
          offlineExpiresAt: null,
          offlineEncryptionKey: null,
        }),
    }),
    {
      name: "laundryangel-auth-session",
      storage: createJSONStorage(() => localStorage),

      // Offline authorization and sensitive reauthorization are memory-only.
      // The API is authoritative for account identity. Do not persist login
      // identifiers in browser storage; RequireAuth refreshes the full user
      // profile from /auth/me before showing authenticated pages.
      partialize: (state) => ({
        user: state.user
          ? { ...state.user, email: "", username: null }
          : null,
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        activeBranchId: state.activeBranchId,
      }),
      version: 2,
      migrate: (persistedState) => {
        const persisted = persistedState as Partial<AuthState>;
        return {
          ...persisted,
          user: persisted.user
            ? { ...persisted.user, email: "", username: null }
            : null,
        } as AuthState;
      },
    },
  ),
);
