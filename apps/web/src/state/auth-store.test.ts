import { beforeEach, describe, expect, it } from "vitest";
import { useAuthStore } from "./auth-store.js";

describe("auth store branch selection", () => {
  beforeEach(() => {
    useAuthStore.setState({
      activeBranchId: "branch-authorized",
      offlineMode: true,
    });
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
