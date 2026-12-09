import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { AuthQueryCacheBoundary } from "../../src/components/auth/AuthQueryCacheBoundary.js";
import { useAuthStore } from "../../src/state/auth-store.js";

const userA = {
  id: "user-a",
  businessId: "business-a",
  role: "BUSINESS_OWNER",
  securityRole: "BUSINESS_OWNER",
  permissions: ["reports.view"],
  branches: [{ id: "branch-a" }],
} as never;

function renderBoundary() {
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <AuthQueryCacheBoundary>
        <div>Application</div>
      </AuthQueryCacheBoundary>
    </QueryClientProvider>,
  );
  queryClient.setQueryData(["private-business-data"], "sensitive");
  return queryClient;
}

describe("AuthQueryCacheBoundary", () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: userA,
      accessToken: "token-a",
      activeBranchId: "branch-a",
      offlineMode: false,
    } as never);
  });

  it("clears cached data when the authenticated user changes", async () => {
    const queryClient = renderBoundary();

    useAuthStore.setState({
      user: { ...userA, id: "user-b" },
    } as never);

    await waitFor(() => {
      expect(queryClient.getQueryData(["private-business-data"])).toBeUndefined();
    });
  });

  it("clears cached data when the business changes", async () => {
    const queryClient = renderBoundary();

    useAuthStore.setState({
      user: { ...userA, businessId: "business-b" },
    } as never);

    await waitFor(() => {
      expect(queryClient.getQueryData(["private-business-data"])).toBeUndefined();
    });
  });

  it("clears cached data when the active branch changes", async () => {
    const queryClient = renderBoundary();

    useAuthStore.setState({ activeBranchId: "branch-b" });

    await waitFor(() => {
      expect(queryClient.getQueryData(["private-business-data"])).toBeUndefined();
    });
  });

  it("clears cached data when permissions or branch memberships change", async () => {
    const queryClient = renderBoundary();

    useAuthStore.setState({
      user: {
        ...userA,
        permissions: ["reports.view", "reports.manage"],
        branches: [{ id: "branch-a" }, { id: "branch-b" }],
      },
    } as never);

    await waitFor(() => {
      expect(queryClient.getQueryData(["private-business-data"])).toBeUndefined();
    });
  });

  it("clears cached data when switching between online and offline sessions", async () => {
    const queryClient = renderBoundary();

    useAuthStore.setState({ offlineMode: true });

    await waitFor(() => {
      expect(queryClient.getQueryData(["private-business-data"])).toBeUndefined();
    });
  });

  it("does not clear cached data for access-token rotation alone", () => {
    const queryClient = renderBoundary();

    useAuthStore.setState({
      accessToken: "token-b",
      refreshToken: "refresh-b",
    });

    expect(queryClient.getQueryData(["private-business-data"])).toBe("sensitive");
  });
});
