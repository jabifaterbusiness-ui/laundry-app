import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SetupPage } from "./SetupPage.js";

const apiFetchMock = vi.hoisted(() => vi.fn());
const setSessionMock = vi.hoisted(() => vi.fn());
const navigateMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api-client.js", () => ({
  apiFetch: apiFetchMock,
  ApiError: class ApiError extends Error {},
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

beforeEach(() => {
  apiFetchMock.mockReset();
  setSessionMock.mockReset();
  navigateMock.mockReset();
});

describe("SetupPage credential lifecycle", () => {
  it("clears the owner password as the setup request starts", async () => {
    let resolveSetup!: (value: never) => void;
    apiFetchMock.mockResolvedValueOnce({ setupRequired: true });
    apiFetchMock.mockReturnValueOnce(new Promise((resolve) => { resolveSetup = resolve; }));
    render(<MemoryRouter><SetupPage /></MemoryRouter>);
    await screen.findByRole("heading", { name: "Create your organisation" });
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Fresh Laundry" } });
    fireEvent.change(screen.getByLabelText("Owner full name"), { target: { value: "Owner Name" } });
    fireEvent.change(screen.getByLabelText("Owner email"), { target: { value: "owner@example.com" } });
    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "Password123!" } });
    fireEvent.click(screen.getByRole("button", { name: "Create organisation" }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(2));
    expect(passwordInput).toHaveValue("");
    resolveSetup({} as never);
  });

  it("clears the owner password after a failed setup request", async () => {
    apiFetchMock.mockResolvedValueOnce({ setupRequired: true });
    apiFetchMock.mockRejectedValueOnce(new Error("Setup failed"));

    render(
      <MemoryRouter>
        <SetupPage />
      </MemoryRouter>,
    );

    await screen.findByRole("heading", { name: "Create your organisation" });
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "Fresh Laundry" },
    });
    fireEvent.change(screen.getByLabelText("Owner full name"), {
      target: { value: "Owner Name" },
    });
    fireEvent.change(screen.getByLabelText("Owner email"), {
      target: { value: "owner@example.com" },
    });

    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "Password123!" } });
    fireEvent.click(screen.getByRole("button", { name: "Create organisation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to create your Laundry Angel organisation.",
    );
    expect(passwordInput).toHaveValue("");
  });

  it("clears the owner password after successful setup", async () => {
    apiFetchMock.mockResolvedValueOnce({ setupRequired: true });
    apiFetchMock.mockResolvedValueOnce({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      user: {
        id: "user-1",
        email: "owner@example.com",
        username: null,
        fullName: "Owner Name",
        role: "Business Owner",
        securityRole: "BUSINESS_OWNER",
        businessId: "business-1",
        branches: [],
        permissions: [],
      },
    });

    render(
      <MemoryRouter>
        <SetupPage />
      </MemoryRouter>,
    );

    await screen.findByRole("heading", { name: "Create your organisation" });
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "Fresh Laundry" },
    });
    fireEvent.change(screen.getByLabelText("Owner full name"), {
      target: { value: "Owner Name" },
    });
    fireEvent.change(screen.getByLabelText("Owner email"), {
      target: { value: "owner@example.com" },
    });

    const passwordInput = screen.getByLabelText("Password");
    fireEvent.change(passwordInput, { target: { value: "Password123!" } });
    fireEvent.click(screen.getByRole("button", { name: "Create organisation" }));

    await waitFor(() => {
      expect(setSessionMock).toHaveBeenCalledWith(
        expect.objectContaining({ accessToken: "access-token" }),
      );
      expect(navigateMock).toHaveBeenCalledWith("/dashboard", { replace: true });
    });
    expect(passwordInput).toHaveValue("");
  });
});
