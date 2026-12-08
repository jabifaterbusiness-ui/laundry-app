import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResetPasswordPage } from "./ResetPasswordPage.js";

const apiFetchMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/api-client.js", () => ({
  apiFetch: apiFetchMock,
  ApiError: class ApiError extends Error {},
}));

describe("ResetPasswordPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requires matching passwords before submitting", async () => {
    render(
      <MemoryRouter initialEntries={["/reset-password?token=test-token"]}>
        <ResetPasswordPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "new-password-123" },
    });

    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "different-password-123" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("Passwords do not match.");

    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText("New password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm password")).toHaveValue("");
  });

  it("rejects a missing reset token before submitting", async () => {
    render(
      <MemoryRouter initialEntries={["/reset-password"]}>
        <ResetPasswordPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("alert"),
    ).toHaveTextContent(
      "This password reset link is missing its reset token.",
    );

    expect(
      screen.getByRole("button", { name: "Update password" }),
    ).toBeDisabled();

    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it("submits the reset token and new password", async () => {
    apiFetchMock.mockResolvedValueOnce({
      message: "Password reset successfully. Please sign in with your new password.",
    });

    render(
      <MemoryRouter initialEntries={["/reset-password?token=test-token"]}>
        <ResetPasswordPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "new-password-123" },
    });

    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "new-password-123" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(apiFetchMock).toHaveBeenCalledWith("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({
          token: "test-token",
          password: "new-password-123",
        }),
      });
    });

    expect(
      await screen.findByRole("status"),
    ).toHaveTextContent(
      "Password reset successfully. Please sign in with your new password.",
    );
    expect(screen.getByLabelText("New password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm password")).toHaveValue("");
  });

  it("clears both password fields while the reset request is pending", async () => {
    let resolveRequest!: (value: { message: string }) => void;
    apiFetchMock.mockReturnValueOnce(new Promise((resolve) => { resolveRequest = resolve; }));
    render(<MemoryRouter initialEntries={["/reset-password?token=test-token"]}><ResetPasswordPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "secret-pass-123" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "secret-pass-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalled());
    expect(screen.getByLabelText("New password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm password")).toHaveValue("");
    resolveRequest({ message: "Password reset successfully." });
  });

  it("clears fields after API failure and never shows an echoed password", async () => {
    apiFetchMock.mockRejectedValueOnce(new (class extends Error { status = 400; })("secret-pass-123 is invalid"));
    render(<MemoryRouter initialEntries={["/reset-password?token=test-token"]}><ResetPasswordPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "secret-pass-123" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "secret-pass-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to reset your password.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("secret-pass-123");
    expect(screen.getByLabelText("New password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm password")).toHaveValue("");
  });

  it("clears fields when navigating away", () => {
    render(<MemoryRouter initialEntries={["/reset-password?token=test-token"]}><ResetPasswordPage /></MemoryRouter>);
    const password = screen.getByLabelText("New password");
    fireEvent.change(password, { target: { value: "secret-pass-123" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "secret-pass-123" } });
    fireEvent.click(screen.getByRole("link", { name: "Back to sign in" }));
    expect(password).toHaveValue("");
    expect(screen.getByLabelText("Confirm password")).toHaveValue("");
  });

  it("clears fields on browser validation failure", () => {
    render(<MemoryRouter initialEntries={["/reset-password?token=test-token"]}><ResetPasswordPage /></MemoryRouter>);
    const password = screen.getByLabelText("New password");
    fireEvent.change(password, { target: { value: "short" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "short" } });
    fireEvent.invalid(password);
    expect(password).toHaveValue("");
    expect(screen.getByLabelText("Confirm password")).toHaveValue("");
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it("clears password input values when unmounted", () => {
    const { unmount } = render(<MemoryRouter initialEntries={["/reset-password?token=test-token"]}><ResetPasswordPage /></MemoryRouter>);
    const password = screen.getByLabelText("New password");
    const confirmation = screen.getByLabelText("Confirm password");
    fireEvent.change(password, { target: { value: "secret-pass-123" } });
    fireEvent.change(confirmation, { target: { value: "secret-pass-123" } });
    unmount();
    expect(password).toHaveValue("");
    expect(confirmation).toHaveValue("");
  });
});
