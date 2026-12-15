import { beforeEach, describe, expect, it } from "vitest";
import { useAuthStore } from "./auth-store.js";

describe("auth store branch selection", () => {
  beforeEach(() => {
    useAuthStore.setState({
      activeBranchId: "branch-authorized",
      offlineMode: true,
    });
  });

  it("does not persist login email or username in browser storage", () => {
    localStorage.removeItem("laundryangel-auth-session");
    useAuthStore.getState().setSession({
      user: {
        id: "user-security-test",
        email: "private-login@example.test",
        username: "private-login-name",
        fullName: "Security Test",
        role: "STAFF",
        securityRole: "STAFF",
        businessId: "business-security-test",
        branches: [],
        permissions: [],
      },
      accessToken: "access-token",
      refreshToken: "refresh-token",
    });

    const persisted = localStorage.getItem("laundryangel-auth-session");
    expect(persisted).not.toContain("private-login@example.test");
    expect(persisted).not.toContain("private-login-name");
    expect(persisted).toContain('"email":""');
    expect(persisted).toContain('"username":null');
  });

  it("keeps the authorized branch when a branch change is attempted offline", () => {
    useAuthStore.getState().setActiveBranch("branch-other");

    expect(useAuthStore.getState().activeBranchId).toBe("branch-authorized");
  });

  it("does not allow clearing the active branch while offline", () => {
    useAuthStore.getState().setActiveBranch(null);

    expect(useAuthStore.getState().activeBranchId).toBe("branch-authorized");
  });

  it("allows branch changes when online", () => {
    useAuthStore.setState({ offlineMode: false });

    useAuthStore.getState().setActiveBranch("branch-other");

    expect(useAuthStore.getState().activeBranchId).toBe("branch-other");
  });

  it("allows clearing the active branch when online", () => {
    useAuthStore.setState({ offlineMode: false });

    useAuthStore.getState().setActiveBranch(null);

    expect(useAuthStore.getState().activeBranchId).toBeNull();
  });
});
