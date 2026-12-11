import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { LoginPage } from "./LoginPage.js";
import { ApiError } from "../../lib/api-client.js";

const apiFetchMock = vi.hoisted(() => vi.fn());
const unlockOfflineAuthorizationMock = vi.hoisted(() => vi.fn());
const setSessionMock = vi.hoisted(() => vi.fn());
const navigateMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api-client.js", () => ({
  apiFetch: apiFetchMock,
  ApiError: class ApiError extends Error {
    constructor(message: string, public status: number) { super(message); }
  },
}));

vi.mock("../../lib/offline-authorization.js", () => ({
  createOfflineAuthorization: vi.fn(),
  unlockOfflineAuthorization: unlockOfflineAuthorizationMock,
}));

vi.mock("../../state/auth-store.js", () => ({
  useAuthStore: (selector: (state: { setSession: typeof setSessionMock }) => unknown) =>
    selector({ setSession: setSessionMock }),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>(
    "react-router-dom",
  );

  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

describe("LoginPage", () => {
  it("explains conditional offline access and online revalidation", () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/can be unlocked after a page reload or browser restart/i)).toBeInTheDocument();
    expect(screen.getByText(/does not delete saved drafts or queued work/i)).toBeInTheDocument();
    expect(screen.getByText(/current account, business, branch, and permissions are checked before any sync/i)).toBeInTheDocument();
  });

  it("explains that an unverifiable grant requires sign-in without deleting saved work", async () => {
    unlockOfflineAuthorizationMock.mockRejectedValueOnce(
      new Error("Offline authorization expiry cannot be verified safely after a page or browser restart."),
    );
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Email or username"), {
      target: { value: "owner@example.com" },
    });
    const password = screen.getByLabelText("Password");
    fireEvent.change(password, { target: { value: "synthetic-password" } });
    fireEvent.click(screen.getByRole("button", { name: /unlock saved workspace offline/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/connect and sign in online/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/does not delete saved drafts or queued work/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/current account, business, branch, and permissions/i);
    expect(password).toHaveValue("");
  });

  it("submits an email or username identifier instead of the legacy email field", async () => {
    apiFetchMock.mockResolvedValueOnce({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      user: {
        id: "user-1",
        email: "owner@example.com",
        username: "owner",
        fullName: "Owner",
        role: "Business Owner",
        securityRole: "BUSINESS_OWNER",
        businessId: "biz-1",
        branches: [],
        permissions: [],
      },
    });

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email or username"), {
      target: { value: "OWNER" },
    });

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(apiFetchMock).toHaveBeenCalledWith("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          identifier: "owner",
          password: "password123",
        }),
      });
    });

    expect(apiFetchMock.mock.calls[0]?.[1]?.body).not.toContain('"email"');
    expect(setSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: "access-token",
        refreshToken: "refresh-token",
      }),
    );
    expect(screen.getByLabelText("Password")).toHaveValue("");
  });

  it("shows the staff access restriction and management instruction on a blocked login", async () => {
    apiFetchMock.mockRejectedValueOnce(
      new ApiError("Your access time has ended. Please contact management.", 403),
    );

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email or username"), {
      target: { value: "staff@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your access time has ended. Please contact management.",
    );
  });

  it("clears the password after a failed login", async () => {
    apiFetchMock.mockRejectedValueOnce(new Error("Invalid credentials"));

    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Email or username"), {
      target: { value: "owner@example.com" },
    });
    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "wrong-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to sign in. Please try again.",
    );
    expect(passwordInput).toHaveValue("");
    expect(apiFetchMock.mock.calls.at(-1)?.[1]?.body).toContain("wrong-password");
  });

  it("clears the password when the user leaves for password recovery", () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "temporary-secret" } });
    fireEvent.click(screen.getByRole("link", { name: "Forgot password?" }));

    expect(passwordInput).toHaveValue("");
  });

  it("clears the password when the user switches to business registration", () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "temporary-secret" } });
    fireEvent.click(
      screen.getByRole("link", { name: "Create your Laundry Angel account" }),
    );

    expect(passwordInput).toHaveValue("");
  });
});
