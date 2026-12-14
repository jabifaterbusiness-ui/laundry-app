import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  globalSearch,
  type GlobalSearchResult,
  type GlobalSearchResultType,
} from "../../lib/search-api.js";
import { useAuthStore } from "../../state/auth-store.js";
import { hasPermission } from "../../lib/permissions.js";
import {
  searchQuickOperations,
  type QuickOperationDefinition,
} from "../../lib/quick-operations-catalog.js";

const RESULT_GROUPS: { type: GlobalSearchResultType; label: string }[] = [
  { type: "CUSTOMER", label: "Customers" },
  { type: "ORDER", label: "Drop-offs / Received Orders" },
  { type: "INVOICE", label: "Invoices" },
  { type: "PAYMENT", label: "Payments" },
  { type: "REFUND", label: "Refunds" },
  { type: "BRANCH", label: "Branches" },
  { type: "SERVICE", label: "Services" },
  { type: "INVENTORY", label: "Inventory" },
  { type: "INVENTORY_MOVEMENT", label: "Inventory activity" },
];

function groupResults(results: GlobalSearchResult[]) {
  return RESULT_GROUPS.map((group) => ({
    ...group,
    results: results.filter((result) => result.type === group.type),
  })).filter((group) => group.results.length > 0);
}

function findExactIdentifierMatches(
  results: GlobalSearchResult[],
  query: string,
) {
  const normalizedQuery = query
    .trim()
    .replace(/^(order|invoice|payment|refund)\s*/i, "")
    .replace(/^[#·]\s*/, "")
    .toUpperCase();

  if (!normalizedQuery) return [];

  return results.filter((result) => {
    const identifier = result.title.match(/^(Order|Invoice|Payment|Refund)\s*(?:#|·)\s*(.+)$/i)?.[2];
    return identifier?.trim().toUpperCase() === normalizedQuery;
  });
}

type SelectableItem =
  | { kind: "quick"; value: QuickOperationDefinition }
  | { kind: "result"; value: GlobalSearchResult };

export function GlobalSearch() {
  const navigate = useNavigate();
  const location = useLocation();

  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const offlineMode = useAuthStore((state) => state.offlineMode);

  const userId = user?.id ?? null;
  const businessId = user?.businessId ?? null;
  const securityRole = user?.securityRole ?? null;
  const permissionKey = [...(user?.permissions ?? [])].sort().join("\u0000");
  const membershipKey = [...(user?.branches ?? [])]
    .map((branch) => branch.id)
    .sort()
    .join("\u0000");

  const contextKey = useMemo(
    () => ({}),
    [
      userId,
      businessId,
      securityRole,
      permissionKey,
      membershipKey,
      accessToken,
      activeBranchId,
      offlineMode,
    ],
  );

  const [query, setQuery] = useState("");
  const [searchSnapshot, setSearchSnapshot] = useState<{
    query: string;
    contextKey: object;
    status: "loading" | "success" | "error";
    results: GlobalSearchResult[];
    error: string | null;
  } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [authorizationInProgress, setAuthorizationInProgress] = useState(false);

  const requestIdRef = useRef(0);
  const pendingEnterRef = useRef(false);

  const trimmedQuery = query.trim();
  const snapshotIsCurrent =
    searchSnapshot?.query === trimmedQuery &&
    searchSnapshot.contextKey === contextKey;

  const isLoading =
    Boolean(trimmedQuery) &&
    (!snapshotIsCurrent || searchSnapshot?.status === "loading");

  const error =
    snapshotIsCurrent && searchSnapshot?.status === "error"
      ? searchSnapshot.error
      : null;

  const results =
    snapshotIsCurrent && searchSnapshot?.status === "success"
      ? searchSnapshot.results
      : [];

  const groups = groupResults(results);
  const exactIdentifierMatches = findExactIdentifierMatches(results, trimmedQuery);
  const exactIdentifierMatch = exactIdentifierMatches.length === 1 ? exactIdentifierMatches[0] : undefined;
  const exactOrderMatch = exactIdentifierMatches.length === 1 && exactIdentifierMatches[0]?.type === "ORDER"
    ? exactIdentifierMatches[0]
    : undefined;
  const hasOrderCandidate = results.some((result) => result.type === "ORDER");
  const isOrderNumberQuery =
    /^(?:order\s*)?#?\s*[a-z0-9-]*\d[a-z0-9-]*$/i.test(
      trimmedQuery.trim(),
    );
  const canCreateCustomer = hasPermission(user, "customers.create");

  const quickOperations = searchQuickOperations(query).filter((operation) =>
    hasPermission(user, operation.permission),
  );

  const orderedResults = groups.flatMap((group) => group.results);

  const selectableItems: SelectableItem[] =
    isLoading || error || !isOpen
      ? []
      : [
          ...quickOperations.map((value) => ({ kind: "quick" as const, value })),
          ...orderedResults.map((value) => ({ kind: "result" as const, value })),
        ];

  function isLiveContext(): boolean {
    const latest = useAuthStore.getState();
    const latestUser = latest.user;

    return (
      latest.accessToken === accessToken &&
      latest.activeBranchId === activeBranchId &&
      latest.offlineMode === offlineMode &&
      (latestUser?.id ?? null) === userId &&
      (latestUser?.businessId ?? null) === businessId &&
      (latestUser?.securityRole ?? null) === securityRole &&
      [...(latestUser?.permissions ?? [])].sort().join("\u0000") === permissionKey &&
      [...(latestUser?.branches ?? [])]
        .map((branch) => branch.id)
        .sort()
        .join("\u0000") === membershipKey
    );
  }

  function clearSearch() {
    requestIdRef.current += 1;
    pendingEnterRef.current = false;
    setActiveIndex(-1);
    setQuery("");
    setSearchSnapshot(null);
    setIsOpen(false);
  }

  function addCustomerFromSearch() {
    const value = query.trim();
    if (!value || !canCreateCustomer || !isLiveContext()) return;

    const digits = value.replace(/[^0-9]/g, "");
    const phoneLike =
      digits.length >= 5 && /^[+0-9().\s-]+$/.test(value);

    const params = new URLSearchParams({ addCustomer: "1" });
    if (phoneLike) params.set("customerPhone", value);

    clearSearch();
    navigate(`/orders?${params.toString()}`);
  }

  function selectResult(result: GlobalSearchResult) {
    if (
      !isLiveContext() ||
      !snapshotIsCurrent ||
      searchSnapshot?.status !== "success" ||
      !searchSnapshot.results.some(
        (candidate) =>
          candidate.id === result.id && candidate.type === result.type,
      )
    ) {
      return;
    }

    clearSearch();
    navigate(
      result.type === "ORDER"
        ? `/order-management?orderId=${encodeURIComponent(result.id)}`
        : result.href,
    );
  }

  function selectQuickOperation(operation: QuickOperationDefinition) {
    if (!isLiveContext()) return;

    clearSearch();
    window.dispatchEvent(
      new CustomEvent("quick-operation:open", { detail: operation }),
    );
  }

  // Clear sensitive search terms when the user navigates to another page.
  useLayoutEffect(() => {
    clearSearch();
    // Location identity is intentionally the trigger for this reset.
  }, [location.key, location.pathname, location.search, location.hash]);

  // Do not leave search terms visible while sensitive authorization is active.
  useEffect(() => {
    const clearForAuthorization = () => {
      setAuthorizationInProgress(true);
      clearSearch();
    };

    const restoreAfterAuthorization = () => {
      setAuthorizationInProgress(false);
      clearSearch();
    };

    window.addEventListener(
      "sensitive-authorization:started",
      clearForAuthorization,
    );
    window.addEventListener(
      "sensitive-authorization:finished",
      restoreAfterAuthorization,
    );

    return () => {
      window.removeEventListener(
        "sensitive-authorization:started",
        clearForAuthorization,
      );
      window.removeEventListener(
        "sensitive-authorization:finished",
        restoreAfterAuthorization,
      );
    };
    // clearSearch is intentionally kept local to this event lifecycle.
  }, []);

  // A context change invalidates the previous snapshot immediately. The same
  // query may then be searched again using the new account/branch credentials.
  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const requestQuery = query.trim();

    setActiveIndex(-1);

    if (!requestQuery) {
      setSearchSnapshot(null);
      pendingEnterRef.current = false;
      return;
    }

    setSearchSnapshot({
      query: requestQuery,
      contextKey,
      status: "loading",
      results: [],
      error: null,
    });

    const timer = window.setTimeout(() => {
      void globalSearch(
        { q: requestQuery, limit: 10 },
        { accessToken },
        activeBranchId,
      )
        .then((nextResults) => {
          if (
            requestId !== requestIdRef.current ||
            !isLiveContext()
          ) {
            return;
          }

          setSearchSnapshot({
            query: requestQuery,
            contextKey,
            status: "success",
            results: nextResults,
            error: null,
          });
          setIsOpen(true);

          if (pendingEnterRef.current) {
            pendingEnterRef.current = false;

            const exactMatches = findExactIdentifierMatches(nextResults, requestQuery);
            const exactMatch = exactMatches.length === 1 ? exactMatches[0] : undefined;
            const firstNonOrder = nextResults.find(
              (result) => result.type !== "ORDER",
            );

            if (exactMatch || (exactMatches.length === 0 && firstNonOrder)) {
              const selected = exactMatch ?? firstNonOrder!;
              clearSearch();
              navigate(
                selected.type === "ORDER"
                  ? `/order-management?orderId=${encodeURIComponent(selected.id)}`
                  : selected.href,
              );
              return;
            }

            const hasAnyResults = nextResults.length > 0;
            const permittedQuickOperations = searchQuickOperations(
              requestQuery,
            ).filter((operation) =>
              hasPermission(useAuthStore.getState().user, operation.permission),
            );

            if (
              !hasAnyResults &&
              hasPermission(useAuthStore.getState().user, "customers.create") &&
              permittedQuickOperations.length === 0
            ) {
              const digits = requestQuery.replace(/[^0-9]/g, "");
              const phoneLike =
                digits.length >= 5 && /^[+0-9().\s-]+$/.test(requestQuery);
              const params = new URLSearchParams({ addCustomer: "1" });
              if (phoneLike) params.set("customerPhone", requestQuery);

              clearSearch();
              navigate(`/orders?${params.toString()}`);
            }
          }
        })
        .catch((err: unknown) => {
          if (
            requestId !== requestIdRef.current ||
            !isLiveContext()
          ) {
            return;
          }

          pendingEnterRef.current = false;
          setSearchSnapshot({
            query: requestQuery,
            contextKey,
            status: "error",
            results: [],
            error:
              err instanceof Error
                ? err.message
                : "Unable to search right now.",
          });
          setIsOpen(true);
        });
    }, 250);

    return () => {
      window.clearTimeout(timer);
      if (requestId === requestIdRef.current) {
        requestIdRef.current += 1;
      }
    };
    // isLiveContext reads the latest store snapshot and is intentionally not
    // a dependency; contextKey captures every authorization-relevant field.
  }, [query, accessToken, activeBranchId, contextKey, navigate]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setIsOpen(false);
      setActiveIndex(-1);
      return;
    }

    if (!isLiveContext()) return;

    if (event.key === "Enter") {
      event.preventDefault();

      if (isLoading) {
        pendingEnterRef.current = true;
        return;
      }

      if (error) return;

      // Open an exact typed identifier only when it identifies one record.
      // Overlapping order/invoice/payment references remain separately selectable.
      if (exactIdentifierMatches.length > 0) {
        if (exactIdentifierMatch) selectResult(exactIdentifierMatch);
        return;
      }

      const selected =
        selectableItems[activeIndex] ?? selectableItems[0];

      // A partial order-number query must not open a different order.
      // Leave the visible results available for explicit selection.
      if (
        isOrderNumberQuery &&
        hasOrderCandidate &&
        !exactIdentifierMatch &&
        selected?.kind === "result" &&
        selected.value.type === "ORDER"
      ) {
        return;
      }

      if (selected) {
        if (selected.kind === "result") {
          selectResult(selected.value);
        } else {
          selectQuickOperation(selected.value);
        }
        return;
      }

      // Never create a customer when the query matched a different order.
      if (
        !hasOrderCandidate &&
        canCreateCustomer &&
        quickOperations.length === 0 &&
        results.length === 0
      ) {
        addCustomerFromSearch();
      }

      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (selectableItems.length === 0) return;

      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;

      setActiveIndex((current) =>
        current < 0
          ? direction > 0
            ? 0
            : selectableItems.length - 1
          : (current + direction + selectableItems.length) %
            selectableItems.length,
      );
    }
  }

  return (
    <div style={{ position: "relative", width: "100%", maxWidth: 560 }}>
      <input
        disabled={authorizationInProgress}
        type="search"
        name="global-search"
        autoComplete="off"
        data-lpignore="true"
        aria-label="Global search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen && Boolean(trimmedQuery)}
        aria-controls="global-search-results"
        aria-activedescendant={
          selectableItems[activeIndex]
            ? `global-search-option-${activeIndex}`
            : undefined
        }
        maxLength={120}
        placeholder="Search name, phone, email, order/invoice number, or an operation..."
        value={query}
        onChange={(event) => {
          const nextQuery = event.target.value;
          requestIdRef.current += 1;
          pendingEnterRef.current = false;
          setActiveIndex(-1);
          setSearchSnapshot(null);
          setQuery(nextQuery);
          setIsOpen(Boolean(nextQuery.trim()));
        }}
        onFocus={() => {
          if (trimmedQuery) setIsOpen(true);
        }}
        onKeyDown={handleKeyDown}
        style={{
          width: "100%",
          boxSizing: "border-box",
          padding: "10px 14px",
          border: "1px solid #ccc",
          borderRadius: 8,
          fontSize: 15,
        }}
      />

      {isOpen && trimmedQuery ? (
        <div
          id="global-search-results"
          role="listbox"
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            left: 0,
            right: 0,
            zIndex: 100,
            background: "#fff",
            border: "1px solid #ddd",
            borderRadius: 8,
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.12)",
            overflow: "hidden",
          }}
        >
          {isLoading ? (
            <div style={{ padding: 16 }}>Searching...</div>
          ) : error ? (
            <div style={{ padding: 16 }}>{error}</div>
          ) : groups.length === 0 &&
            quickOperations.length === 0 &&
            !hasOrderCandidate &&
            !canCreateCustomer ? (
            <div style={{ padding: 16 }}>No results found.</div>
          ) : (
            <>
              {quickOperations.length > 0 ? (
                <section>
                  <div
                    style={{
                      padding: "8px 14px",
                      fontSize: 12,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      borderBottom: "1px solid #eee",
                    }}
                  >
                    Quick Operations
                  </div>

                  {quickOperations.map((operation, index) => (
                    <button
                      key={`quick-operation-${operation.code}`}
                      type="button"
                      role="option"
                      id={`global-search-option-${index}`}
                      aria-selected={activeIndex === index}
                      onClick={() => selectQuickOperation(operation)}
                      style={{
                        display: "block",
                        width: "100%",
                        textAlign: "left",
                        border: 0,
                        background: "transparent",
                        padding: "11px 14px",
                        cursor: "pointer",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <strong>{operation.code}</strong>
                        <span style={{ fontWeight: 600 }}>
                          {operation.name}
                        </span>
                      </div>
                      <div style={{ fontSize: 13, marginTop: 3 }}>
                        {operation.description}
                      </div>
                    </button>
                  ))}
                </section>
              ) : null}

              {groups.length === 0 &&
              quickOperations.length === 0 &&
              hasOrderCandidate &&
              exactOrderMatch ? (
                <div style={{ padding: 16 }}>
                  Matching order found. Press Enter to open Order Management.
                </div>
              ) : null}

              {groups.length === 0 &&
              quickOperations.length === 0 &&
              hasOrderCandidate &&
              !exactOrderMatch ? (
                <div style={{ padding: 16 }}>
                  No exact order-number match. Check the order number and try again.
                </div>
              ) : null}

              {groups.length === 0 &&
              quickOperations.length === 0 &&
              !hasOrderCandidate &&
              canCreateCustomer ? (
                <section style={{ padding: 14, borderTop: "1px solid #eee" }}>
                  <div style={{ fontWeight: 600 }}>
                    No matching customer, order, invoice, payment, or refund.
                  </div>
                  <button
                    type="button"
                    role="option"
                    id="global-search-option-0"
                    aria-selected={activeIndex === 0}
                    onClick={addCustomerFromSearch}
                    style={{
                      display: "block",
                      width: "100%",
                      marginTop: 8,
                      textAlign: "left",
                      border: "1px solid #ccc",
                      borderRadius: 6,
                      background: "#f8fafc",
                      padding: "11px 14px",
                      cursor: "pointer",
                    }}
                  >
                    <strong>+ Add New Customer</strong>
                    <div style={{ fontSize: 13, marginTop: 3 }}>
                      Create a customer and continue to a new drop-off / received order
                    </div>
                  </button>
                </section>
              ) : null}

              {groups.map((group) => (
                <section key={group.type}>
                  <div
                    style={{
                      padding: "8px 14px",
                      fontSize: 12,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      borderBottom: "1px solid #eee",
                    }}
                  >
                    {group.label}
                  </div>

                  {group.results.map((result) => {
                    const index =
                      quickOperations.length +
                      orderedResults.findIndex(
                        (item) =>
                          item.id === result.id && item.type === result.type,
                      );

                    return (
                      <button
                        key={`${result.type}-${result.id}`}
                        type="button"
                        role="option"
                        id={`global-search-option-${index}`}
                        aria-selected={activeIndex === index}
                        onClick={() => selectResult(result)}
                        style={{
                          display: "block",
                          width: "100%",
                          textAlign: "left",
                          border: 0,
                          background: "transparent",
                          padding: "11px 14px",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>{result.title}</div>
                        <div style={{ fontSize: 13, marginTop: 3 }}>
                          {result.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </section>
              ))}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
