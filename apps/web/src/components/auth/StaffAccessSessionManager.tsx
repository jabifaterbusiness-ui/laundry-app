import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../lib/api-client.js";
import { getStaffAccessStatus } from "../../lib/staff-access-api.js";
import { revokeSession } from "../../lib/auth-api.js";
import { useAuthStore } from "../../state/auth-store.js";

/**
 * Re-check the active branch access window periodically so an idle session
 * is signed out shortly after management's scheduled logout time. API
 * middleware remains authoritative and enforces the window on every request.
 */
export function StaffAccessSessionManager() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const refreshToken = useAuthStore((state) => state.refreshToken);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const clearSession = useAuthStore((state) => state.clearSession);
  const user = useAuthStore((state) => state.user);
  const setActiveBranch = useAuthStore((state) => state.setActiveBranch);

  const accessStatusQuery = useQuery({
    queryKey: ["staff-access-session", activeBranchId],
    queryFn: () => getStaffAccessStatus(accessToken ?? "", activeBranchId ?? ""),
    enabled: Boolean(accessToken && activeBranchId),
    refetchInterval: 60_000,
    retry: false,
  });

  useEffect(() => {
    const error = accessStatusQuery.error;
    if (
      error instanceof ApiError &&
      (error.status === 403 || error.status === 401) &&
      error.message.toLowerCase().includes("staff access")
    ) {
      window.alert(error.message);
      if (error.status === 401) {
        clearSession();
      } else if ((user?.branches.length ?? 0) <= 1) {
        if (refreshToken) {
          void revokeSession(refreshToken).catch(() => undefined).finally(clearSession);
        } else {
          clearSession();
        }
      } else {
        setActiveBranch(null);
      }
    }
  }, [accessStatusQuery.error, clearSession, refreshToken, setActiveBranch, user?.branches.length]);

  return null;
}
