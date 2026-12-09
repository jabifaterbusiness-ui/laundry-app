import {
  useLayoutEffect,
  useState,
  type PropsWithChildren,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "../../state/auth-store.js";

/**
 * Prevents cached business data from crossing user, business, branch,
 * permission, membership, or online/offline context boundaries.
 *
 * Access-token rotation alone does not change the authorization identity and
 * therefore does not discard otherwise valid cached data.
 */
export function AuthQueryCacheBoundary({ children }: PropsWithChildren) {
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const offlineMode = useAuthStore((state) => state.offlineMode);

  const contextKey = JSON.stringify({
    userId: user?.id ?? null,
    businessId: user?.businessId ?? null,
    role: user?.role ?? null,
    securityRole: user?.securityRole ?? null,
    permissions: [...(user?.permissions ?? [])].sort(),
    branches: [...(user?.branches ?? [])]
      .map((branch) => ({
        id: branch.id,
        name: branch.name,
        isActive: branch.isActive ?? true,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    activeBranchId,
    offlineMode,
  });

  const [readyContextKey, setReadyContextKey] = useState(contextKey);

  useLayoutEffect(() => {
    if (readyContextKey === contextKey) {
      return;
    }

    queryClient.clear();
    setReadyContextKey(contextKey);
  }, [contextKey, queryClient, readyContextKey]);

  if (readyContextKey !== contextKey) {
    return null;
  }

  return <>{children}</>;
}
