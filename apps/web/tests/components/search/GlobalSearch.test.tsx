import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { GlobalSearch } from "../../../src/components/search/GlobalSearch.js";
import { useAuthStore } from "../../../src/state/auth-store.js";
import * as searchApi from "../../../src/lib/search-api.js";
import type { QuickOperationDefinition } from "../../../src/lib/quick-operations-catalog.js";

vi.mock("../../../src/lib/search-api.js");

const mockedSearchApi = vi.mocked(searchApi);

function LocationProbe() {
  const location = useLocation();

  return (
    <div data-testid="location">
      {location.pathname}{location.search}
    </div>
  );
}

function RouteChanger() {
  const navigate = useNavigate();

  return (
    <button type="button" onClick={() => navigate("/orders")}>
      Change route
    </button>
  );
}

function renderSearch() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <GlobalSearch />
      <LocationProbe />
      <RouteChanger />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();

  useAuthStore.setState({
    user: {
      id: "user-1",
      email: "test@example.com",
      username: null,
      fullName: "Test User",
      role: "STAFF",
      securityRole: "STAFF",
      businessId: "business-1",
      branches: [{ id: "branch-1", name: "Main Branch" }],
      permissions: [
        "customers.create",
        "customers.view",
        "customers.update",
        "orders.view",
        "orders.update",
        "invoices.view",
        "invoices.manage",
        "payments.manage",
        "inventory.manage",
        "migrations.manage",
      ],
    },
    accessToken: "test-token",
    refreshToken: "refresh-token",
    activeBranchId: "branch-1",
    sensitiveAuthorization: null,
    sensitiveAuthorizationExpiresAt: null,
    sensitiveAuthorizationInactivityTimeoutMs: null,
    offlineMode: false,
    offlineExpiresAt: null,
    offlineEncryptionKey: null,
  });

  mockedSearchApi.globalSearch.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GlobalSearch", () => {
  it("renders the global search input", () => {
    renderSearch();

    expect(
      screen.getByRole("combobox", { name: /global search/i }),
    ).toBeInTheDocument();
  });

  it("searches after the debounce and displays grouped results", async () => {
    const user = userEvent.setup();

    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "CUSTOMER",
        id: "customer-1",
        title: "Jane Doe",
        subtitle: "08012345678",
        href: "/customers",
      },
      {
        type: "ORDER",
        id: "order-1",
        title: "Order #00001",
        subtitle: "Jane Doe · RECEIVED",
        href: "/orders",
      },
      {
        type: "INVOICE",
        id: "invoice-1",
        title: "Invoice #INV-00001",
        subtitle: "Jane Doe · ISSUED",
        href: "/invoices",
      },
    ]);

    renderSearch();

    await user.type(
      screen.getByRole("combobox", { name: /global search/i }),
      "Jane",
    );

    expect(
      await screen.findByRole("option", { name: /Jane Doe 08012345678/i }),
    ).toBeInTheDocument();

    expect(screen.getByText("Customers")).toBeInTheDocument();
    expect(screen.getByText("Orders")).toBeInTheDocument();
    expect(screen.getByText("Invoices")).toBeInTheDocument();

    expect(mockedSearchApi.globalSearch).toHaveBeenCalledWith(
      { q: "Jane", limit: 10 },
      { accessToken: "test-token" },
      "branch-1",
    );
  });


  it("shows matching quick operations alongside normal search results", async () => {
    const user = userEvent.setup();

    mockedSearchApi.globalSearch.mockResolvedValue([]);

    renderSearch();

    await user.type(
      screen.getByRole("combobox", { name: /global search/i }),
      "MCB",
    );

    expect(
      await screen.findByRole("option", {
        name: /MCB Manual Cloud Backup/i,
      }),
    ).toBeInTheDocument();

    expect(screen.getByText("Quick Operations")).toBeInTheDocument();
  });

  it("exposes the search combobox accessibly and supports Arrow key selection", async () => {
    const user = userEvent.setup();
    mockedSearchApi.globalSearch.mockResolvedValue([
      { type: "ORDER", id: "order-1", title: "Order #00001", subtitle: "Jane · RECEIVED", href: "/orders" },
      { type: "REFUND", id: "refund-1", title: "Refund #R-100", subtitle: "Invoice #00001 · POSTED", href: "/payments" },
    ]);

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    await user.type(input, "00001");

    expect(await screen.findByRole("option", { name: /Refund #R-100/i })).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Refunds")).toBeInTheDocument();

    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(screen.getByTestId("location")).toHaveTextContent("/order-management?orderId=order-1");
  });

  it("navigates interleaved results in the exact visible DOM order", async () => {
    const user = userEvent.setup();
    mockedSearchApi.globalSearch.mockResolvedValue([
      { type: "REFUND", id: "refund-late", title: "Refund result", subtitle: "Matched", href: "/payments" },
      { type: "ORDER", id: "order-middle", title: "Order result", subtitle: "Matched", href: "/orders" },
      { type: "CUSTOMER", id: "customer-first", title: "Customer result", subtitle: "Matched", href: "/customers" },
    ]);
    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    await user.type(input, "Matched");
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Customer resultMatched", "Order resultMatched", "Refund resultMatched",
    ]);
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", options[0]!.id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", options[1]!.id);
    await user.keyboard("{ArrowUp}");
    expect(input).toHaveAttribute("aria-activedescendant", options[0]!.id);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByTestId("location")).toHaveTextContent("/order-management?orderId=order-middle");
  });

  it("ignores a delayed response after the query is cleared", async () => {
    const user = userEvent.setup();
    let resolveSearch!: (results: searchApi.GlobalSearchResult[]) => void;
    mockedSearchApi.globalSearch.mockImplementation(() => new Promise((resolve) => { resolveSearch = resolve; }));

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    await user.type(input, "old query");
    await waitFor(() => expect(mockedSearchApi.globalSearch).toHaveBeenCalled());
    await user.clear(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("location")).toHaveTextContent("/");
    resolveSearch([{ type: "CUSTOMER", id: "late", title: "Late result", subtitle: "08000000000", href: "/customers" }]);

    await waitFor(() => expect(screen.queryByText("Late result")).not.toBeInTheDocument());
    expect(input).toHaveAttribute("aria-expanded", "false");
  });

  it("cannot activate prior results while a replacement query is debouncing or loading", async () => {
    vi.useFakeTimers();
    let resolveFirst!: (results: searchApi.GlobalSearchResult[]) => void;
    let resolveSecond!: (results: searchApi.GlobalSearchResult[]) => void;
    mockedSearchApi.globalSearch
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    fireEvent.change(input, { target: { value: "first query" } });
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(mockedSearchApi.globalSearch).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveFirst([{ type: "ORDER", id: "old-order", title: "Old order", subtitle: "First query", href: "/orders" }]);
    });
    expect(screen.getByRole("option", { name: /Old order/i })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant");

    fireEvent.change(input, { target: { value: "second query" } });
    expect(screen.getByText("Searching...")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Old order/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute("aria-activedescendant");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByTestId("location")).toHaveTextContent("/");
    expect(mockedSearchApi.globalSearch).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(250); });
    expect(mockedSearchApi.globalSearch).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("option", { name: /Old order/i })).not.toBeInTheDocument();
    await act(async () => {
      resolveSecond([{ type: "INVOICE", id: "new-invoice", title: "New invoice", subtitle: "Second query", href: "/invoices" }]);
    });
    expect(screen.getByRole("option", { name: /New invoice/i })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: /New invoice/i }).id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("location")).toHaveTextContent("/invoices");
  });

  it.each(["enter", "arrow-enter", "mouse"] as const)(
    "invalidates completed branch results before %s can activate them",
    async (activation) => {
      vi.useFakeTimers();
      let resolveBranchB!: (results: searchApi.GlobalSearchResult[]) => void;
      mockedSearchApi.globalSearch
        .mockResolvedValueOnce([
          { type: "ORDER", id: "branch-a-order", title: "Branch A order", subtitle: "Private A result", href: "/orders" },
        ])
        .mockImplementationOnce(() => new Promise((resolve) => { resolveBranchB = resolve; }));

      renderSearch();
      const input = screen.getByRole("combobox", { name: /global search/i });
      fireEvent.change(input, { target: { value: "private result" } });
      await act(async () => { vi.advanceTimersByTime(250); });
      const oldOption = screen.getByRole("option", { name: /Branch A order/i });
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(input).toHaveAttribute("aria-activedescendant", oldOption.id);

      act(() => {
        useAuthStore.setState({ activeBranchId: "branch-2" });
        if (activation === "arrow-enter") fireEvent.keyDown(input, { key: "ArrowDown" });
        if (activation === "mouse") fireEvent.click(oldOption);
        else fireEvent.keyDown(input, { key: "Enter" });
      });

      expect(screen.getByTestId("location")).toHaveTextContent("/");
      expect(screen.queryByRole("option", { name: /Branch A order/i })).not.toBeInTheDocument();
      expect(input).not.toHaveAttribute("aria-activedescendant");

      await act(async () => { vi.advanceTimersByTime(250); });
      expect(mockedSearchApi.globalSearch).toHaveBeenLastCalledWith(
        { q: "private result", limit: 10 },
        { accessToken: "test-token" },
        "branch-2",
      );
      await act(async () => {
        resolveBranchB([
          { type: "INVOICE", id: "branch-b-invoice", title: "Branch B invoice", subtitle: "Current result", href: "/invoices" },
        ]);
      });
      expect(screen.getByRole("option", { name: /Branch B invoice/i })).toBeInTheDocument();
      fireEvent.keyDown(input, { key: "Enter" });
      expect(screen.getByTestId("location")).toHaveTextContent("/invoices");
    },
  );

  it("invalidates completed results immediately when account or business changes", async () => {
    vi.useFakeTimers();
    mockedSearchApi.globalSearch.mockResolvedValueOnce([
      { type: "CUSTOMER", id: "business-a-customer", title: "Business A customer", subtitle: "Private A result", href: "/customers" },
    ]);
    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    fireEvent.change(input, { target: { value: "private result" } });
    await act(async () => { vi.advanceTimersByTime(250); });
    const oldOption = screen.getByRole("option", { name: /Business A customer/i });

    await act(async () => {
      useAuthStore.setState({
        user: {
          ...useAuthStore.getState().user!,
          id: "user-2",
          businessId: "business-2",
          branches: [{ id: "branch-2", name: "Branch Two" }],
        },
        accessToken: "second-account-token",
        activeBranchId: "branch-2",
      });
      fireEvent.click(oldOption);
    });

    expect(screen.getByTestId("location")).toHaveTextContent("/");
    expect(screen.queryByRole("option", { name: /Business A customer/i })).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute("aria-activedescendant");
  });

  it("ignores an earlier account and branch response after switching context while pending", async () => {
    vi.useFakeTimers();
    let resolveFirst!: (results: searchApi.GlobalSearchResult[]) => void;
    let resolveSecond!: (results: searchApi.GlobalSearchResult[]) => void;
    mockedSearchApi.globalSearch
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    fireEvent.change(input, { target: { value: "shared query" } });
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(mockedSearchApi.globalSearch).toHaveBeenCalledTimes(1);

    await act(async () => {
      useAuthStore.setState({
        user: {
          ...useAuthStore.getState().user!,
          id: "user-2",
          businessId: "business-2",
          branches: [{ id: "branch-2", name: "Branch Two" }],
        },
        accessToken: "second-account-token",
        activeBranchId: "branch-2",
      });
    });
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(mockedSearchApi.globalSearch).toHaveBeenCalledTimes(2);
    expect(mockedSearchApi.globalSearch).toHaveBeenLastCalledWith(
      { q: "shared query", limit: 10 },
      { accessToken: "second-account-token" },
      "branch-2",
    );

    await act(async () => {
      resolveSecond([
        { type: "ORDER", id: "current-order", title: "Current account order", subtitle: "New context", href: "/orders" },
      ]);
    });
    expect(screen.getByRole("option", { name: /Current account order/i })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant");
    await act(async () => {
      resolveFirst([
        { type: "ORDER", id: "stale-order", title: "Stale account order", subtitle: "Old context", href: "/orders" },
      ]);
    });
    expect(screen.getByRole("option", { name: /Current account order/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Stale account order/i })).not.toBeInTheDocument();
  });

  it("ignores out-of-order results after rapid non-empty query changes", async () => {
    vi.useFakeTimers();
    let resolveOld!: (results: searchApi.GlobalSearchResult[]) => void;
    let resolveCurrent!: (results: searchApi.GlobalSearchResult[]) => void;
    mockedSearchApi.globalSearch
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveCurrent = resolve; }));

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    fireEvent.change(input, { target: { value: "old" } });
    await act(async () => { vi.advanceTimersByTime(250); });
    fireEvent.change(input, { target: { value: "current" } });
    await act(async () => { vi.advanceTimersByTime(250); });
    expect(mockedSearchApi.globalSearch).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveOld([{ type: "CUSTOMER", id: "stale", title: "Stale response", subtitle: "Old", href: "/customers" }]);
    });
    expect(screen.queryByText("Stale response")).not.toBeInTheDocument();
    await act(async () => {
      resolveCurrent([{ type: "CUSTOMER", id: "current", title: "Current response", subtitle: "Current", href: "/customers" }]);
    });
    expect(screen.getByRole("option", { name: /Current response/i })).toBeInTheDocument();
    expect(screen.queryByText("Stale response")).not.toBeInTheDocument();
  });

  it("opens a quick operation event when a shortcut is selected", async () => {
    const user = userEvent.setup();
    const events: QuickOperationDefinition[] = [];

    function listener(event: Event) {
      events.push(
        (event as CustomEvent<QuickOperationDefinition>).detail,
      );
    }

    window.addEventListener("quick-operation:open", listener);

    try {
      mockedSearchApi.globalSearch.mockResolvedValue([]);

      renderSearch();

      const input = screen.getByRole("combobox", {
        name: /global search/i,
      });

      await user.type(input, "MCB");

      await user.click(
        await screen.findByRole("option", {
          name: /MCB Manual Cloud Backup/i,
        }),
      );

      expect(events).toHaveLength(1);
      expect(events[0]?.code).toBe("MCB");
      expect(input).toHaveValue("");
    } finally {
      window.removeEventListener("quick-operation:open", listener);
    }
  });

  it("shows an empty state when no results are returned", async () => {
    const user = userEvent.setup();

    mockedSearchApi.globalSearch.mockResolvedValue([]);

    renderSearch();

    await user.type(
      screen.getByRole("combobox", { name: /global search/i }),
      "Unknown",
    );

    expect(
      await screen.findByText("No matching customer, order, or invoice."),
    ).toBeInTheDocument();
  });

  it("shows an error when search fails", async () => {
    const user = userEvent.setup();

    mockedSearchApi.globalSearch.mockRejectedValue(
      new Error("Search service unavailable"),
    );

    renderSearch();

    await user.type(
      screen.getByRole("combobox", { name: /global search/i }),
      "Jane",
    );

    expect(
      await screen.findByText("Search service unavailable"),
    ).toBeInTheDocument();
  });

  it("navigates when a result is clicked", async () => {
    const user = userEvent.setup();

    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "ORDER",
        id: "order-1",
        title: "Order #00001",
        subtitle: "Jane Doe · RECEIVED",
        href: "/orders",
      },
    ]);

    renderSearch();

    await user.type(
      screen.getByRole("combobox", { name: /global search/i }),
      "00001",
    );

    await user.click(
      await screen.findByRole("option", { name: /Order #00001/i }),
    );

    expect(screen.getByTestId("location")).toHaveTextContent("/order-management?orderId=order-1");
    expect(
      screen.getByRole("combobox", { name: /global search/i }),
    ).toHaveValue("");
  });

  it("selects the first result when Enter is pressed", async () => {
    const user = userEvent.setup();

    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "CUSTOMER",
        id: "customer-1",
        title: "Jane Doe",
        subtitle: "08012345678",
        href: "/customers",
      },
      {
        type: "ORDER",
        id: "order-1",
        title: "Order #00001",
        subtitle: "Jane Doe · RECEIVED",
        href: "/orders",
      },
    ]);

    renderSearch();

    const input = screen.getByRole("combobox", {
      name: /global search/i,
    });

    await user.type(input, "Jane");

    await screen.findByRole("option", {
      name: /Jane Doe 08012345678/i,
    });

    await user.keyboard("{Enter}");

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/customers",
    );
  });

  it("closes the results when Escape is pressed", async () => {
    const user = userEvent.setup();

    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "CUSTOMER",
        id: "customer-1",
        title: "Jane Doe",
        subtitle: "08012345678",
        href: "/customers",
      },
    ]);

    renderSearch();

    const input = screen.getByRole("combobox", {
      name: /global search/i,
    });

    await user.type(input, "Jane");

    expect(
      await screen.findByRole("option", {
        name: /Jane Doe 08012345678/i,
      }),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(
        screen.queryByRole("option", {
          name: /Jane Doe 08012345678/i,
        }),
      ).not.toBeInTheDocument();
    });
  });

  it("clears results when the query is cleared", async () => {
    const user = userEvent.setup();

    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "CUSTOMER",
        id: "customer-1",
        title: "Jane Doe",
        subtitle: "08012345678",
        href: "/customers",
      },
    ]);

    renderSearch();

    const input = screen.getByRole("combobox", {
      name: /global search/i,
    });

    await user.type(input, "Jane");

    expect(
      await screen.findByRole("option", {
        name: /Jane Doe 08012345678/i,
      }),
    ).toBeInTheDocument();

    await user.clear(input);

    expect(
      screen.queryByRole("option", {
        name: /Jane Doe 08012345678/i,
      }),
    ).not.toBeInTheDocument();
  });

  it("opens the exact order selected from the suggestions", async () => {
    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "ORDER",
        id: "order-42",
        title: "Order #00042",
        subtitle: "Ada Laundry · RECEIVED",
        href: "/orders?orderId=order-42",
      },
    ]);

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    fireEvent.change(input, { target: { value: "00042" } });

    expect(
      await screen.findByRole("option", { name: /Order #00042/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /Order #00042/i }));

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/order-management?orderId=order-42",
    );
    expect(input).toHaveValue("");
  });

  it("keeps customer, order, and invoice matches in their own groups", async () => {
    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "CUSTOMER",
        id: "customer-1",
        title: "Adam",
        subtitle: "08012345678",
        href: "/orders?customerId=customer-1",
      },
      {
        type: "ORDER",
        id: "order-1",
        title: "Order #00022",
        subtitle: "Adam · RECEIVED",
        href: "/orders?orderId=order-1",
      },
      {
        type: "INVOICE",
        id: "invoice-1",
        title: "Invoice #00022",
        subtitle: "Adam · ISSUED",
        href: "/invoices?invoiceId=invoice-1",
      },
    ]);

    renderSearch();
    fireEvent.change(
      screen.getByRole("combobox", { name: /global search/i }),
      { target: { value: "00022" } },
    );

    expect(
      await screen.findByRole("option", { name: /Adam 08012345678/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Order #00022/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Invoice #00022/i })).toBeInTheDocument();

    expect(screen.getByText("Customers")).toBeInTheDocument();
    expect(screen.getByText("Orders")).toBeInTheDocument();
    expect(screen.getByText("Invoices")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /Invoice #00022/i }));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/invoices?invoiceId=invoice-1",
    );
  });

  it("honours Enter pressed before the debounced exact-order search completes", async () => {
    let resolveSearch!: (results: Array<{
      type: "ORDER";
      id: string;
      title: string;
      subtitle: string;
      href: string;
    }>) => void;

    mockedSearchApi.globalSearch.mockReturnValue(
      new Promise((resolve) => {
        resolveSearch = resolve;
      }),
    );

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });

    fireEvent.change(input, { target: { value: "00005" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(mockedSearchApi.globalSearch).toHaveBeenCalled(),
    );

    resolveSearch([
      {
        type: "ORDER",
        id: "order-5",
        title: "Order #00005",
        subtitle: "Aaron Daniel · RECEIVED",
        href: "/orders?orderId=order-5",
      },
    ]);

    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/order-management?orderId=order-5",
      ),
    );
  });

  it("prioritizes an exact order number over a broader order match", async () => {
    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "ORDER",
        id: "order-100005",
        title: "Order #100005",
        subtitle: "Other Customer · RECEIVED",
        href: "/orders?orderId=order-100005",
      },
      {
        type: "ORDER",
        id: "order-5",
        title: "Order #00005",
        subtitle: "Aaron Daniel · RECEIVED",
        href: "/orders?orderId=order-5",
      },
    ]);

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    fireEvent.change(input, { target: { value: "00005" } });

    await screen.findByRole("option", { name: /Order #00005/i });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/order-management?orderId=order-5",
      ),
    );
  });

  it("does not open a different order on a partial order-number match", async () => {
    mockedSearchApi.globalSearch.mockResolvedValue([
      {
        type: "ORDER",
        id: "order-100005",
        title: "Order #100005",
        subtitle: "Other Customer · RECEIVED",
        href: "/orders?orderId=order-100005",
      },
    ]);

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    fireEvent.change(input, { target: { value: "00005" } });

    expect(
      await screen.findByRole("option", { name: /Order #100005/i }),
    ).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.getByTestId("location")).toHaveTextContent("/");
    expect(input).toHaveValue("00005");
    expect(
      screen.queryByRole("option", { name: /Add New Customer/i }),
    ).not.toBeInTheDocument();
  });

  it("carries a phone-like query into the Add New Customer flow", async () => {
    mockedSearchApi.globalSearch.mockResolvedValue([]);

    renderSearch();
    fireEvent.change(
      screen.getByRole("combobox", { name: /global search/i }),
      { target: { value: "08012345678" } },
    );

    fireEvent.click(
      await screen.findByRole("option", { name: /Add New Customer/i }),
    );

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/orders?addCustomer=1&customerPhone=08012345678",
    );
  });

  it("does not expose Manual Cloud Backup without migrations.manage", async () => {
    useAuthStore.setState((state) => ({
      user: state.user
        ? {
            ...state.user,
            permissions: state.user.permissions.filter(
              (permission) => permission !== "migrations.manage",
            ),
          }
        : null,
    }));

    mockedSearchApi.globalSearch.mockResolvedValue([]);

    renderSearch();
    fireEvent.change(
      screen.getByRole("combobox", { name: /global search/i }),
      { target: { value: "MCB" } },
    );

    expect(await screen.findByText("No matching customer, order, or invoice.")).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /MCB Manual Cloud Backup/i }),
    ).not.toBeInTheDocument();
  });

  it("clears and disables search during sensitive password authorization", () => {
    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });

    fireEvent.change(input, { target: { value: "staff@example.com" } });
    expect(input).toHaveValue("staff@example.com");

    act(() => {
      window.dispatchEvent(new Event("sensitive-authorization:started"));
    });

    expect(input).toHaveValue("");
    expect(input).toBeDisabled();

    act(() => {
      window.dispatchEvent(new Event("sensitive-authorization:finished"));
    });

    expect(input).toHaveValue("");
    expect(input).toBeEnabled();
  });

  it("clears the query when navigation changes the current route", async () => {
    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });

    fireEvent.change(input, { target: { value: "Ada" } });
    expect(input).toHaveValue("Ada");

    fireEvent.click(screen.getByRole("button", { name: "Change route" }));

    await waitFor(() => expect(input).toHaveValue(""));
    expect(screen.getByTestId("location")).toHaveTextContent("/orders");
  });

  it("does not restore an in-flight search after route navigation", async () => {
    let resolveSearch!: (results: Array<{
      type: "CUSTOMER";
      id: string;
      title: string;
      subtitle: string;
      href: string;
    }>) => void;

    mockedSearchApi.globalSearch.mockReturnValue(
      new Promise((resolve) => {
        resolveSearch = resolve;
      }),
    );

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });

    fireEvent.change(input, { target: { value: "private customer" } });

    await waitFor(() =>
      expect(mockedSearchApi.globalSearch).toHaveBeenCalled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Change route" }));
    await waitFor(() => expect(input).toHaveValue(""));

    resolveSearch([
      {
        type: "CUSTOMER",
        id: "customer-private",
        title: "Private Customer",
        subtitle: "08000000000",
        href: "/customers/customer-private",
      },
    ]);

    await waitFor(() =>
      expect(screen.queryByText("Private Customer")).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("location")).toHaveTextContent("/orders");
  });


  it("opens the selected customer's Order Management account", async () => {
    const user = userEvent.setup();
    mockedSearchApi.globalSearch.mockResolvedValue([{
      type: "CUSTOMER",
      id: "customer-42",
      title: "Ada Laundry",
      subtitle: "08012345678",
      href: "/orders?customerId=customer-42&openAccount=1",
    }]);

    renderSearch();
    await user.type(screen.getByRole("combobox", { name: /global search/i }), "Ada Laundry");
    const customer = await screen.findByRole("option", { name: /Ada Laundry/ });
    await user.click(customer);

    expect(screen.getByTestId("location")).toHaveTextContent("/orders?customerId=customer-42&openAccount=1");
  });

  it("shows payment results and opens the exact payment record", async () => {
    const user = userEvent.setup();
    mockedSearchApi.globalSearch.mockResolvedValue([{
      type: "PAYMENT",
      id: "payment-42",
      title: "Payment · BANK-REF-42",
      subtitle: "Ada Laundry · Invoice #00042 · POSTED",
      href: "/payments?paymentId=payment-42",
    }]);

    renderSearch();
    await user.type(screen.getByRole("combobox", { name: /global search/i }), "BANK-REF-42");
    const payment = await screen.findByRole("option", { name: /Payment · BANK-REF-42/ });
    expect(screen.getByText("Payments")).toBeInTheDocument();
    await user.click(payment);

    expect(screen.getByTestId("location")).toHaveTextContent("/payments?paymentId=payment-42");
  });

  it("does not guess when an exact order number also matches an invoice number", async () => {
    const user = userEvent.setup();
    mockedSearchApi.globalSearch.mockResolvedValue([
      { type: "ORDER", id: "order-22", title: "Order #00022", subtitle: "Adam · RECEIVED", href: "/orders?orderId=order-22" },
      { type: "INVOICE", id: "invoice-22", title: "Invoice #00022", subtitle: "Adam · ISSUED", href: "/invoices?invoiceId=invoice-22" },
    ]);

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    await user.type(input, "00022");
    await screen.findByRole("option", { name: /Invoice #00022/ });
    await user.keyboard("{Enter}");

    expect(screen.getByTestId("location")).toHaveTextContent("/");
    expect(screen.getByRole("option", { name: /Order #00022/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Invoice #00022/ })).toBeInTheDocument();
  });

  it("opens an exact payment reference when Enter is pressed before search completes", async () => {
    let resolveSearch!: (results: searchApi.GlobalSearchResult[]) => void;
    mockedSearchApi.globalSearch.mockReturnValue(new Promise((resolve) => { resolveSearch = resolve; }));

    renderSearch();
    const input = screen.getByRole("combobox", { name: /global search/i });
    fireEvent.change(input, { target: { value: "BANK-REF-42" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(mockedSearchApi.globalSearch).toHaveBeenCalled());
    resolveSearch([{
      type: "PAYMENT",
      id: "payment-42",
      title: "Payment · BANK-REF-42",
      subtitle: "Ada Laundry · Invoice #00042 · POSTED",
      href: "/payments?paymentId=payment-42",
    }]);

    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/payments?paymentId=payment-42"));
  });

});
