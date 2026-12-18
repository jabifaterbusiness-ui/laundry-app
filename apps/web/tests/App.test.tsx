import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { App } from "../src/App.js";

describe("App routing", () => {
  it("renders the public homepage at /", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", {
        name: /run your laundry business with clarity and control/i,
      }),
    ).toBeInTheDocument();

    expect(
      screen.getAllByRole("link", { name: /get started/i }).length,
    ).toBeGreaterThan(0);
  });

  it("renders the login form at /login", async () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByLabelText(/email/i)).toBeInTheDocument();
    expect(await screen.findByLabelText(/password/i)).toBeInTheDocument();
  });
});
