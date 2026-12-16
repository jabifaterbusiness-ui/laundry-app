import { useEffect, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { ApiError } from "../../lib/api-client.js";
import { getCustomer, listCustomers } from "../../lib/customers-api.js";
import { getOrder, listAllOrders } from "../../lib/orders-api.js";
import { listInvoices } from "../../lib/invoices-api.js";
import { listInventoryItems } from "../../lib/inventory-api.js";
import { saveOrderWorkspaceState } from "../../lib/order-workspace-persistence.js";
import { listOfflineSyncOperations } from "../../lib/offline-sync-queue.js";
import {
  createCloudBackupRun,
  getCloudBackupIdempotencyKey,
  clearCloudBackupIdempotencyKey,
  getCloudBackupSettings,
  listCloudBackupConnections,
} from "../../lib/data-management-api.js";
import { publishCloudBackupNotification } from "../../lib/cloud-backup-notifications.js";
import { useSensitiveAuthorization } from "../auth/SensitiveAuthorizationProvider.js";
import { createManualLocalBackup } from "../data-management/LocalBackupManager.js";
import {
  executeQuickOperation,
} from "../../lib/quick-operations-api.js";
import type { QuickOperationDefinition } from "../../lib/quick-operations-catalog.js";
import { useAuthStore } from "../../state/auth-store.js";
import { useOrderWorkspaceStore } from "../../state/order-workspace-store.js";

interface Props {
  operation: QuickOperationDefinition | null;
  initialRecordId?: string;
  onClose: () => void;
}

const IMPLEMENTED_OPERATIONS = [
  "MCB",
  "MLB",
  "MU",
  "TO",
  "TC",
  "MC",
  "VO",
  "RF",
  "RI",
  "RS",
  "RC",
  "SI",
  "SR",
  "SO",
  "SC",
  "SOS",
] as const;

function isImplemented(code: string) {
  return IMPLEMENTED_OPERATIONS.includes(
    code as (typeof IMPLEMENTED_OPERATIONS)[number],
  );
}

function fieldLabel(code: string) {
  switch (code) {
    case "MU":
    case "TO":
    case "SO":
      return "Order number";
    case "MC":
      return "Source customer";
    case "TC":
    case "SC":
      return "Customer ID";
    case "VO":
      return "Order number or invoice number";
    case "RF":
      return "Order number or invoice number";
    case "RI":
    case "RS":
    case "RC":
      return "Invoice number";
    case "SI":
    case "SR":
      return "Inventory item";
    default:
      return "Record ID";
  }
}

const inputStyle = {
  width: "100%",
  boxSizing: "border-box" as const,
  padding: "10px 12px",
  border: "1px solid #ccc",
  borderRadius: 7,
  fontSize: 14,
};

const labelStyle = {
  display: "block",
  fontSize: 13,
  fontWeight: 700,
  marginBottom: 6,
};

function Field({
  label,
  value,
  onChange,
  disabled,
  type = "text",
  min,
  step,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  type?: string;
  min?: string;
  step?: string;
  placeholder?: string;
}) {
  return (
    <div style={{ marginTop: 14 }}>
      <label style={labelStyle}>{label}</label>
      <input
        aria-label={label}
        type={type}
        min={min}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        style={inputStyle}
      />
    </div>
  );
}

export function QuickOperationLauncher({
  operation,
  initialRecordId = "",
  onClose,
}: Props) {
  const accessToken = useAuthStore((state) => state.accessToken);
  const offlineEncryptionKey = useAuthStore((state) => state.offlineEncryptionKey);
  const activeBranchId = useAuthStore((state) => state.activeBranchId);
  const user = useAuthStore((state) => state.user);
  const { requestSensitiveAuthorization } = useSensitiveAuthorization();

  const workspaces = useOrderWorkspaceStore((state) => state.workspaces);
  const activeWorkspaceId = useOrderWorkspaceStore(
    (state) => state.activeWorkspaceId,
  );
  const openWorkspace = useOrderWorkspaceStore(
    (state) => state.openWorkspace,
  );
  const switchWorkspace = useOrderWorkspaceStore(
    (state) => state.switchWorkspace,
  );
  const clearWorkspaces = useOrderWorkspaceStore(
    (state) => state.clearWorkspaces,
  );

  const pendingOrderMutations = useIsMutating({
    mutationKey: ["orders"],
  });

  const [recordId, setRecordId] = useState(initialRecordId);
  const [customerId, setCustomerId] = useState("");
  const [targetCustomerSearch, setTargetCustomerSearch] = useState("");
  const [sourceCustomerSearch, setSourceCustomerSearch] = useState("");
  const [sourceCustomers, setSourceCustomers] = useState<Array<{ id: string; name: string; phone: string; email: string | null }>>([]);
  const [sourceCustomersLoading, setSourceCustomersLoading] = useState(false);
  const [sourceCustomersError, setSourceCustomersError] = useState<string | null>(null);
  const [targetCustomers, setTargetCustomers] = useState<Array<{ id: string; name: string; phone: string; email: string | null }>>([]);
  const [targetCustomersLoading, setTargetCustomersLoading] = useState(false);
  const [targetCustomersError, setTargetCustomersError] = useState<string | null>(null);
  const [sourceCustomerId, setSourceCustomerId] = useState("");
  const [sourceOrders, setSourceOrders] = useState<Array<{ id: string; orderNumber: string; status: string }>>([]);
  const [sourceOrdersLoading, setSourceOrdersLoading] = useState(false);
  const [sourceOrdersError, setSourceOrdersError] = useState<string | null>(null);
  const [referenceOrders, setReferenceOrders] = useState<Array<{ id: string; orderNumber: string; customerName: string; status: string }>>([]);
  const [referenceOrdersLoading, setReferenceOrdersLoading] = useState(false);
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [referenceInvoices, setReferenceInvoices] = useState<Array<{ id: string; invoiceNumber: string; orderNumber: string; customerName: string }>>([]);
  const [referenceInvoicesLoading, setReferenceInvoicesLoading] = useState(false);
  const [inventorySearch, setInventorySearch] = useState("");
  const [referenceInventoryItems, setReferenceInventoryItems] = useState<Array<{ id: string; name: string; sku: string | null }>>([]);
  const [referenceInventoryLoading, setReferenceInventoryLoading] = useState(false);
  const [quantity, setQuantity] = useState("1");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("RECEIVED");
  const [method, setMethod] = useState("CASH");
  const [receiptType, setReceiptType] = useState("CUSTOMER");
  const [channel, setChannel] = useState("EMAIL");
  const [confirmed, setConfirmed] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!error && !success) return;
    const timeout = window.setTimeout(() => {
      setError(null);
      setSuccess(null);
    }, 3000);
    return () => window.clearTimeout(timeout);
  }, [error, success]);

  useEffect(() => {
    setRecordId(initialRecordId);
    setCustomerId("");
    setTargetCustomerSearch("");
    setSourceCustomerSearch("");
    setSourceCustomers([]);
    setSourceCustomersLoading(false);
    setSourceCustomersError(null);
    setTargetCustomers([]);
    setTargetCustomersError(null);
    setSourceCustomerId("");
    setSourceOrders([]);
    setSourceOrdersLoading(false);
    setSourceOrdersError(null);
    setReferenceOrders([]);
    setReferenceOrdersLoading(false);
    setInvoiceSearch("");
    setReferenceInvoices([]);
    setReferenceInvoicesLoading(false);
    setInventorySearch("");
    setReferenceInventoryItems([]);
    setReferenceInventoryLoading(false);
    setQuantity("1");
    setAmount("");
    setReason("");
    setReference("");
    setNote("");
    setStatus("RECEIVED");
    setMethod("CASH");
    setReceiptType("CUSTOMER");
    setChannel("EMAIL");
    setConfirmed(false);
    setIsSubmitting(false);
    setError(null);
    setSuccess(null);
  }, [operation, initialRecordId]);

  useEffect(() => {
    if (!operation || (!["MC", "TO", "TC"].includes(operation.code)) || !accessToken || !activeBranchId) {
      setTargetCustomers([]);
      setTargetCustomersLoading(false);
      return;
    }

    let active = true;
    setTargetCustomersLoading(true);
    setTargetCustomersError(null);
    listCustomers({
      page: 1,
      pageSize: 100,
      search: targetCustomerSearch.trim() || undefined,
      status: "all",
    }, { accessToken })
      .then((response) => {
        if (!active) return;
        const excludedSourceCustomerId = operation.code === "MC" || operation.code === "TC" ? recordId : sourceCustomerId;
        setTargetCustomers(response.data
          .filter((customer) => customer.lifecycleStatus !== "MERGED" && (operation.code !== "MC" || customer.ownerBranchId === activeBranchId) && customer.id !== excludedSourceCustomerId)
          .map((customer) => ({ id: customer.id, name: customer.name, phone: customer.phone, email: customer.email ?? null })));
      })
      .catch((error: unknown) => {
        if (!active) return;
        setTargetCustomersError(error instanceof Error ? error.message : "Unable to load destination customers.");
      })
      .finally(() => {
        if (active) setTargetCustomersLoading(false);
      });

    return () => { active = false; };
  }, [operation?.code, accessToken, activeBranchId, targetCustomerSearch, recordId, sourceCustomerId]);

  useEffect(() => {
    if (!operation || (!["MC", "TO", "TC", "SC"].includes(operation.code)) || !accessToken || !activeBranchId) {
      setSourceCustomers([]);
      setSourceCustomersLoading(false);
      return;
    }
    let active = true;
    setSourceCustomersError(null);
    setSourceCustomersLoading(true);
    listCustomers({ page: 1, pageSize: 100, search: sourceCustomerSearch.trim() || undefined, status: "all" }, { accessToken })
      .then((response) => {
        if (!active) return;
        setSourceCustomers(response.data
          .filter((customer) => customer.lifecycleStatus !== "MERGED" && (operation.code !== "MC" || customer.ownerBranchId === activeBranchId))
          .map((customer) => ({ id: customer.id, name: customer.name, phone: customer.phone, email: customer.email ?? null })));
      })
      .catch((error: unknown) => {
        if (active) setSourceCustomersError(error instanceof Error ? error.message : "Unable to search source customers.");
      })
      .finally(() => { if (active) setSourceCustomersLoading(false); });
    return () => { active = false; };
  }, [operation?.code, accessToken, activeBranchId, sourceCustomerSearch]);

  useEffect(() => {
    if (!operation || (operation.code !== "MU" && operation.code !== "SO") || !accessToken || !activeBranchId) {
      setReferenceOrders([]);
      setReferenceOrdersLoading(false);
      return;
    }
    let active = true;
    setReferenceOrdersLoading(true);
    listAllOrders({}, { accessToken }, activeBranchId)
      .then((orders) => {
        if (!active) return;
        setReferenceOrders(orders.map((order) => ({
          id: order.id,
          orderNumber: order.orderNumber,
          customerName: order.customer?.name ?? "Customer unavailable",
          status: order.status,
        })));
      })
      .catch((error: unknown) => {
        if (active) setError(error instanceof Error ? error.message : "Unable to load branch orders.");
      })
      .finally(() => { if (active) setReferenceOrdersLoading(false); });
    return () => { active = false; };
  }, [operation?.code, accessToken, activeBranchId]);

  useEffect(() => {
    if (!operation || !["RI", "RS", "RC"].includes(operation.code) || !accessToken || !activeBranchId) {
      setReferenceInvoices([]);
      setReferenceInvoicesLoading(false);
      return;
    }
    let active = true;
    setReferenceInvoicesLoading(true);
    listInvoices({ page: 1, pageSize: 100, search: invoiceSearch.trim() || undefined }, { accessToken }, activeBranchId)
      .then((response) => {
        if (!active) return;
        setReferenceInvoices(response.data.map((invoice) => ({
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          orderNumber: invoice.order.orderNumber,
          customerName: invoice.customerName,
        })));
      })
      .catch((error: unknown) => {
        if (active) setError(error instanceof Error ? error.message : "Unable to load branch invoices.");
      })
      .finally(() => { if (active) setReferenceInvoicesLoading(false); });
    return () => { active = false; };
  }, [operation?.code, accessToken, activeBranchId, invoiceSearch]);

  useEffect(() => {
    if (!operation || !["SI", "SR"].includes(operation.code) || !accessToken || !activeBranchId) {
      setReferenceInventoryItems([]);
      setReferenceInventoryLoading(false);
      return;
    }
    let active = true;
    setReferenceInventoryLoading(true);
    listInventoryItems({ isActive: true, search: inventorySearch.trim() || undefined, page: 1, pageSize: 100 }, { accessToken })
      .then((response) => {
        if (active) setReferenceInventoryItems(response.items.map((item) => ({ id: item.id, name: item.name, sku: item.sku })));
      })
      .catch((error: unknown) => {
        if (active) setError(error instanceof Error ? error.message : "Unable to load inventory items.");
      })
      .finally(() => { if (active) setReferenceInventoryLoading(false); });
    return () => { active = false; };
  }, [operation?.code, accessToken, activeBranchId, inventorySearch]);

  useEffect(() => {
    if (operation?.code !== "TO" || !sourceCustomerId || !accessToken || !activeBranchId) {
      setSourceOrders([]);
      setSourceOrdersLoading(false);
      setSourceOrdersError(null);
      return;
    }
    let active = true;
    setSourceOrdersLoading(true);
    setSourceOrdersError(null);
    listAllOrders({ customerId: sourceCustomerId }, { accessToken }, activeBranchId)
      .then((orders) => {
        if (!active) return;
        setSourceOrders(orders.map((order) => ({ id: order.id, orderNumber: order.orderNumber, status: order.status })));
      })
      .catch((error: unknown) => {
        if (active) setSourceOrdersError(error instanceof Error ? error.message : "Unable to load orders for the selected source customer.");
      })
      .finally(() => { if (active) setSourceOrdersLoading(false); });
    return () => { active = false; };
  }, [operation?.code, sourceCustomerId, accessToken, activeBranchId]);

  useEffect(() => {
    if (!operation) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSubmitting) {
        onClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [operation, isSubmitting, onClose]);

  if (!operation) {
    return null;
  }

  const activeOperation = operation;
  const implemented = isImplemented(activeOperation.code);

  function validate(): Record<string, unknown> | null {
    if (activeOperation.code === "MCB" || activeOperation.code === "MLB" || activeOperation.code === "SOS") {
      return {};
    }

    if (activeOperation.code !== "TO" && !recordId.trim()) {
      setError(`${fieldLabel(activeOperation.code)} is required.`);
      return null;
    }

    switch (activeOperation.code) {
      case "MU":
        return {
          orderId: recordId.trim(),
          status,
        };

      case "TO":
        if (!sourceCustomerId) {
          setError("Select the source customer.");
          return null;
        }
        if (!recordId.trim()) {
          setError("Select the source order.");
          return null;
        }
        if (!customerId.trim()) {
          setError("Select a destination customer.");
          return null;
        }

        return {
          orderId: recordId.trim(),
          customerId: customerId.trim(),
        };

      case "TC":
      case "MC":
        if (!customerId.trim()) {
          setError("Select a destination customer.");
          return null;
        }

        return {
          customerId: recordId.trim(),
          targetCustomerId: customerId.trim(),
        };

      case "VO":
        return {
          recordReference: recordId.trim(),
        };

      case "RF": {
        const parsedAmount = Number(amount);

        if (
          !Number.isInteger(parsedAmount) ||
          parsedAmount <= 0
        ) {
          setError("Refund amount must be a positive whole number.");
          return null;
        }

        return {
          recordReference: recordId.trim(),
          amount: parsedAmount,
          method,
          ...(reference.trim()
            ? { reference: reference.trim() }
            : {}),
          ...(note.trim()
            ? { note: note.trim() }
            : {}),
        };
      }

      case "RI":
        return {
          invoiceId: recordId.trim(),
          receiptType,
        };

      case "RS":
        return {
          invoiceId: recordId.trim(),
          channel,
        };

      case "RC":
        return {
          invoiceId: recordId.trim(),
        };

      case "SO":
        return {
          orderId: recordId.trim(),
        };

      case "SC":
        return {
          customerId: recordId.trim(),
        };

      case "SI":
      case "SR": {
        const parsedQuantity = Number(quantity);

        if (
          !Number.isInteger(parsedQuantity) ||
          parsedQuantity < 1
        ) {
          setError("Quantity must be a positive whole number.");
          return null;
        }

        return {
          inventoryItemId: recordId.trim(),
          quantity: parsedQuantity,
          ...(reference.trim()
            ? { reference: reference.trim() }
            : {}),
        };
      }

      default:
        setError("This Quick Operation is not supported.");
        return null;
    }
  }

  async function switchToOrder(orderId: string) {
    const order = await getOrder(
      orderId,
      { accessToken },
      activeBranchId,
    );

    const existingWorkspace = workspaces.find(
      (workspace) => workspace.activeOrder?.id === order.id,
    );

    if (existingWorkspace) {
      switchWorkspace(existingWorkspace.id);
      return;
    }

    const customer = await getCustomer(order.customerId, {
      accessToken,
    });

    const workspaceId = openWorkspace(customer, {
      order,
      draft: {
        customerId: customer.id,
      },
    });

    switchWorkspace(workspaceId);
  }

  async function switchToCustomer(customerIdToSwitch: string) {
    const customer = await getCustomer(customerIdToSwitch, {
      accessToken,
    });

    const existingWorkspace = workspaces.find(
      (workspace) => workspace.customer.id === customer.id,
    );

    if (existingWorkspace) {
      switchWorkspace(existingWorkspace.id);
      return;
    }

    openWorkspace(customer);
  }

  async function submit() {
    setError(null);
    setSuccess(null);

    if (!implemented) {
      setError(
        `Quick operation ${activeOperation.code} is not implemented yet.`,
      );
      return;
    }

    if (
      activeOperation.sensitive &&
      !reason.trim()
    ) {
      setError("A reason is required for this sensitive operation.");
      return;
    }

    if (
      activeOperation.requiresConfirmation &&
      !confirmed
    ) {
      setError(
        "Please confirm that you want to perform this operation.",
      );
      return;
    }

    if (
      activeOperation.code === "SOS" &&
      pendingOrderMutations > 0
    ){
      setError(
        "SOS is temporarily blocked while an order operation is still in progress. Please wait and try again.",
      );
      return;
    }

    const input = validate();

    if (!input) {
      return;
    }

    setIsSubmitting(true);

    try {
      if (activeOperation.code === "MCB") {
        if (user?.securityRole !== "BUSINESS_OWNER") {
          throw new Error("Only the Business Owner can run manual cloud backups.");
        }
      }

      if (activeOperation.code === "MLB") {
        if (!user?.businessId || !activeBranchId) {
          throw new Error("A business account and active branch are required to create a local backup.");
        }
        const backup = await createManualLocalBackup(
          user.businessId,
          activeBranchId,
          { accessToken },
        );
        setSuccess(`Encrypted local backup saved as ${backup.fileName} in ${backup.destination}.`);
        return;
      }

      if (activeOperation.code === "MCB") {
        publishCloudBackupNotification({
          status: "progress",
          title: "Manual cloud backup",
          message: "Preparing your encrypted backup and checking the configured cloud destination.",
          source: "manual",
        });
        const [connections, settings] = await Promise.all([
          listCloudBackupConnections({ accessToken }),
          getCloudBackupSettings({ accessToken }),
        ]);
        const verified = connections.filter(
          (connection) => connection.status === "CONNECTED" && Boolean(connection.verifiedAt),
        );
        const destination =
          verified.find((connection) => connection.id === settings.destinationConnectionId) ??
          verified[0];
        if (!destination) {
          throw new Error("No verified cloud destination is available. Connect and verify a cloud provider in Backup & Data Management before using MCB.");
        }
        const authorization = await requestSensitiveAuthorization();
        if (!authorization) {
          throw new Error("Sensitive authorization was cancelled. No cloud backup was started.");
        }
        const businessId = user?.businessId ?? "";
        const idempotencyKey = getCloudBackupIdempotencyKey(businessId, destination.id);
        const run = await createCloudBackupRun(destination.id, {
          accessToken,
          sensitiveAuthorization: authorization,
        }, idempotencyKey);
        if (run.status !== "SUCCEEDED") {
          throw new Error(run.errorMessage || "The cloud backup did not complete successfully.");
        }
        clearCloudBackupIdempotencyKey(businessId, destination.id);
        publishCloudBackupNotification({
          status: "success",
          title: "Manual cloud backup",
          message: `Encrypted backup saved successfully to ${destination.displayName}.`,
          source: "manual",
          runId: run.id,
        });
        setSuccess(`Cloud backup completed successfully using ${destination.displayName}.`);
        return;
      }

      if (activeOperation.code === "SOS") {
        if (!user?.businessId || !activeBranchId) {
          throw new Error(
            "A valid business, user, and active branch are required to safely stop the application.",
          );
        }

        saveOrderWorkspaceState(
          user.businessId,
          user.id,
          activeBranchId,
          workspaces,
          activeWorkspaceId,
          offlineEncryptionKey,
        );

        const pendingOfflineOperations =
          await listOfflineSyncOperations(
            user.businessId,
            activeBranchId,
            "PENDING",
          );

        await executeQuickOperation(
          {
            code: activeOperation.code,
            input: {
              pendingOfflineOperationCount:
                pendingOfflineOperations.length,
            },
            confirmed,
            reason: reason.trim(),
          },
          { accessToken },
          activeBranchId,
        );

        clearWorkspaces();

        setSuccess(
          "Safe stop completed. Your active order workspace has been safely saved.",
        );
        return;
      }

      if (activeOperation.code === "SO") {
        await executeQuickOperation(
          {
            code: activeOperation.code,
            input,
            confirmed,
          },
          { accessToken },
          activeBranchId,
        );

        await switchToOrder(recordId.trim());

        setSuccess("Order workspace switched successfully.");
        return;
      }

      if (activeOperation.code === "SC") {
        await executeQuickOperation(
          {
            code: activeOperation.code,
            input,
            confirmed,
          },
          { accessToken },
          activeBranchId,
        );

        await switchToCustomer(recordId.trim());

        setSuccess("Customer workspace switched successfully.");
        return;
      }

      const response = await executeQuickOperation(
        {
          code: activeOperation.code,
          input,
          confirmed,
          ...(reason.trim()
            ? { reason: reason.trim() }
            : {}),
        },
        { accessToken },
        activeBranchId,
      );

      if (activeOperation.code === "RI") {
        const result = response.result as {
          receiptType?: string;
        };

        setSuccess(
          `${result.receiptType ?? receiptType} receipt loaded successfully.`,
        );
      } else if (activeOperation.code === "RC") {
        const result = response.result as {
          reconciled?: boolean;
          issueCount?: number;
        };

        setSuccess(
          result.reconciled
            ? "Reconciliation completed successfully with no outstanding issues."
            : `Reconciliation completed with ${result.issueCount ?? 0} issue(s).`,
        );
      } else if (activeOperation.code === "RS") {
        const result = response.result as { channel?: string; status?: string };
        setSuccess(result.channel === "EMAIL" && result.status === "SUBMITTED"
          ? "Receipt email submitted to the provider. Delivery is not confirmed."
          : "Receipt message submitted successfully.");
      } else {
        setSuccess(
          `${activeOperation.name} completed successfully.`,
        );
      }
    } catch (err: unknown) {
      const message = err instanceof ApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : "The operation could not be completed. Please try again.";
      if (activeOperation.code === "MCB") {
        publishCloudBackupNotification({
          status: "error",
          title: "Manual cloud backup",
          message,
          source: "manual",
        });
      }
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  const showRecordId = activeOperation.code !== "SOS" && activeOperation.code !== "MCB" && activeOperation.code !== "MLB" && !["MC", "TO", "TC", "SC"].includes(activeOperation.code);

  return (
    <div
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0, 0, 0, 0.38)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${activeOperation.code} ${activeOperation.name}`}
        style={{
          width: "100%",
          maxWidth: 520,
          maxHeight: "90vh",
          overflowY: "auto",
          background: "#fff",
          borderRadius: 14,
          boxShadow: "0 20px 60px rgba(0, 0, 0, 0.22)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "18px 20px",
            borderBottom: "1px solid #eee",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
            }}
          >
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                minWidth: 42,
                height: 30,
                padding: "0 8px",
                borderRadius: 7,
                background: "#111",
                color: "#fff",
                fontWeight: 800,
                fontSize: 13,
              }}
            >
              {activeOperation.code}
            </span>

            <h2 style={{ margin: 0, fontSize: 20 }}>
              {activeOperation.name}
            </h2>
          </div>

          <p
            style={{
              margin: "10px 0 0",
              color: "#555",
              lineHeight: 1.5,
              fontSize: 14,
            }}
          >
            {activeOperation.description}
          </p>
        </div>

        <div style={{ padding: 20 }}>
          {!implemented ? (
            <div
              style={{
                padding: 14,
                borderRadius: 8,
                background: "#f6f6f6",
                color: "#555",
                lineHeight: 1.5,
              }}
            >
              This operation is not currently available.
            </div>
          ) : (
            <>


      {activeOperation.code === "MCB" ? (
        <div style={{ padding: 14, borderRadius: 8, background: "#eef6ff", color: "#174a78", lineHeight: 1.5, fontSize: 13 }}>
          LaundryAngel will use your last selected verified cloud destination, or the first verified destination if none is selected. Your backup remains encrypted before upload.
        </div>
      ) : null}

      {showRecordId ? (
        activeOperation.code === "MU" || activeOperation.code === "SO" ? (
          <div style={{ marginTop: 14 }}>
            <label style={labelStyle}>{fieldLabel(activeOperation.code)}</label>
            <select aria-label={fieldLabel(activeOperation.code)} value={recordId} onChange={(event) => setRecordId(event.target.value)} disabled={isSubmitting || referenceOrdersLoading} style={inputStyle}>
              <option value="">Select an order</option>
              {referenceOrders.map((order) => <option key={order.id} value={order.id}>#{order.orderNumber} · {order.customerName} · {order.status.replaceAll("_", " ")}</option>)}
            </select>
            {referenceOrdersLoading ? <p role="status">Loading branch orders…</p> : null}
            {!referenceOrdersLoading && referenceOrders.length === 0 ? <p>No orders are available in this branch.</p> : null}
          </div>
        ) : ["SI", "SR"].includes(activeOperation.code) ? (
          <div style={{ marginTop: 14 }}>
            <label style={labelStyle}>{fieldLabel(activeOperation.code)}</label>
            <input type="search" aria-label="Search inventory items" value={inventorySearch} onChange={(event) => setInventorySearch(event.target.value)} placeholder="Search item name or SKU" disabled={isSubmitting} style={inputStyle} />
            <select aria-label={fieldLabel(activeOperation.code)} value={recordId} onChange={(event) => setRecordId(event.target.value)} disabled={isSubmitting || referenceInventoryLoading} style={{ ...inputStyle, marginTop: 8 }}>
              <option value="">Select an inventory item</option>
              {referenceInventoryItems.map((item) => <option key={item.id} value={item.id}>{item.name}{item.sku ? ` · SKU ${item.sku}` : ""}</option>)}
            </select>
            {referenceInventoryLoading ? <p role="status">Searching inventory…</p> : null}
            {!referenceInventoryLoading && referenceInventoryItems.length === 0 ? <p>No matching active inventory items found.</p> : null}
          </div>
        ) : ["RI", "RS", "RC"].includes(activeOperation.code) ? (
          <div style={{ marginTop: 14 }}>
            <label style={labelStyle}>{fieldLabel(activeOperation.code)}</label>
            <input type="search" aria-label="Search invoices by number or order number" value={invoiceSearch} onChange={(event) => setInvoiceSearch(event.target.value)} placeholder="Search invoice or order number" disabled={isSubmitting} style={inputStyle} />
            <select aria-label={fieldLabel(activeOperation.code)} value={recordId} onChange={(event) => setRecordId(event.target.value)} disabled={isSubmitting || referenceInvoicesLoading} style={{ ...inputStyle, marginTop: 8 }}>
              <option value="">Select an invoice</option>
              {referenceInvoices.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.invoiceNumber} · Order #{invoice.orderNumber} · {invoice.customerName}</option>)}
            </select>
            {referenceInvoicesLoading ? <p role="status">Searching invoices…</p> : null}
            {!referenceInvoicesLoading && referenceInvoices.length === 0 ? <p>No matching invoices found.</p> : null}
          </div>
        ) : (
          <Field
            label={fieldLabel(activeOperation.code)}
            value={recordId}
            onChange={setRecordId}
            placeholder={["VO", "RF"].includes(activeOperation.code) ? "Enter order or invoice number" : "Enter record reference"}
            disabled={isSubmitting}
          />
        )
      ) : null}

              {activeOperation.code === "MU" ? (
                <div style={{ marginTop: 14 }}>
                  <label style={labelStyle}>Drop-off / Received Order Status</label>
                  <select
                    aria-label="Drop-off / Received Order Status"
                    value={status}
                    onChange={(event) => setStatus(event.target.value)}
                    disabled={isSubmitting}
                    style={inputStyle}
                  >
                    <option value="RECEIVED">Drop-off / Received Order</option>
                    <option value="IN_PROGRESS">In Progress</option>
                    <option value="READY_FOR_PICKUP">Ready for Pickup</option>
                    <option value="PICKED_UP">Picked Up</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="CANCELLED">Cancelled</option>
                  </select>
                </div>
              ) : null}

              {["MC", "TO", "TC", "SC"].includes(activeOperation.code) ? (
                <div style={{ marginTop: 14 }}>
                  <label style={labelStyle}>Find source customer</label>
                  <input aria-label="Find source customer" value={sourceCustomerSearch} onChange={(event) => { setSourceCustomerSearch(event.target.value); setRecordId(""); setSourceCustomerId(""); setCustomerId(""); }} placeholder="Search by name, phone, email or order number" disabled={isSubmitting} style={inputStyle} />
                  <label style={{ ...labelStyle, marginTop: 12 }}>{activeOperation.code === "MC" ? "Customer to merge from" : activeOperation.code === "SC" ? "Customer to switch" : "Source customer"}</label>
                  <select aria-label={activeOperation.code === "SC" ? "Customer to switch" : "Source customer"} value={activeOperation.code === "TO" ? sourceCustomerId : recordId} onChange={(event) => { if (activeOperation.code === "TO") { setSourceCustomerId(event.target.value); setRecordId(""); } else { setRecordId(event.target.value); setSourceCustomerId(""); } setCustomerId(""); }} disabled={isSubmitting || sourceCustomersLoading} style={inputStyle}>
                    <option value="">Select source customer</option>
                    {sourceCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` — ${customer.phone}` : ""}{customer.email ? ` · ${customer.email}` : ""}</option>)}
                  </select>
                  {sourceCustomersLoading ? <p role="status">Searching source customers…</p> : null}
                  {sourceCustomersError ? <p role="alert">{sourceCustomersError}</p> : null}
                  {activeOperation.code === "TO" ? (
                    <>
                      <label style={{ ...labelStyle, marginTop: 12 }}>Source order</label>
                      <select aria-label="Source order" value={recordId} onChange={(event) => setRecordId(event.target.value)} disabled={isSubmitting || !sourceCustomerId || sourceOrdersLoading} style={inputStyle}>
                        <option value="">Select an order</option>
                        {sourceOrders.map((order) => <option key={order.id} value={order.id}>#{order.orderNumber} · {order.status === "RECEIVED" ? "Drop-off / Received Order" : order.status.replaceAll("_", " ")}</option>)}
                      </select>
                      {sourceOrdersLoading ? <p role="status">Loading source customer orders…</p> : null}
                      {sourceOrdersError ? <p role="alert">{sourceOrdersError}</p> : null}
                      {sourceCustomerId && !sourceOrdersLoading && !sourceOrdersError && sourceOrders.length === 0 ? <p>No orders found for this customer.</p> : null}
                    </>
                  ) : null}
                </div>
              ) : null}

              {activeOperation.code === "TO" || activeOperation.code === "MC" || activeOperation.code === "TC" ? (
                <div style={{ marginTop: 14 }}>
                  <label style={labelStyle}>Find destination customer</label>
                  <input
                    aria-label="Find destination customer"
                    value={targetCustomerSearch}
                    onChange={(event) => { setTargetCustomerSearch(event.target.value); setCustomerId(""); }}
                    placeholder="Search by name, phone, email or order number"
                    disabled={isSubmitting}
                    style={inputStyle}
                  />
                  <label style={{ ...labelStyle, marginTop: 12 }}>Destination customer</label>
                  <select
                    aria-label="Destination customer"
                    value={customerId}
                    onChange={(event) => setCustomerId(event.target.value)}
                    disabled={isSubmitting || targetCustomersLoading}
                    style={inputStyle}
                  >
                    <option value="">Select a customer in this branch</option>
                    {targetCustomers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}{customer.phone ? ` — ${customer.phone}` : ""}{customer.email ? ` · ${customer.email}` : ""}
                      </option>
                    ))}
                  </select>
                  {targetCustomersLoading ? <p role="status">Loading branch customers…</p> : null}
                  {targetCustomersError ? <p role="alert">{targetCustomersError}</p> : null}
                  {!targetCustomersLoading && !targetCustomersError && targetCustomers.length === 0 ? (
                    <p>No other eligible customers found in this branch.</p>
                  ) : null}
                </div>
              ) : activeOperation.code === "TC" ? (
                <Field
                  label="Target Customer ID"
                  value={customerId}
                  onChange={setCustomerId}
                  placeholder="Enter target customer ID"
                  disabled={isSubmitting}
                />
              ) : null}

              {activeOperation.code === "RF" ? (
                <>
                  <Field
                    label="Refund Amount"
                    value={amount}
                    onChange={setAmount}
                    type="number"
                    min="1"
                    step="1"
                    placeholder="Enter amount"
                    disabled={isSubmitting}
                  />

                  <div style={{ marginTop: 14 }}>
                    <label style={labelStyle}>Refund Method</label>
                    <select
                      aria-label="Refund Method"
                      value={method}
                      onChange={(event) => setMethod(event.target.value)}
                      disabled={isSubmitting}
                      style={inputStyle}
                    >
                      <option value="CASH">Cash</option>
                      <option value="TRANSFER">Transfer</option>
                      <option value="POS">POS</option>
                    </select>
                  </div>

                  <Field
                    label="Reference"
                    value={reference}
                    onChange={setReference}
                    placeholder="Optional reference"
                    disabled={isSubmitting}
                  />

                  <Field
                    label="Note"
                    value={note}
                    onChange={setNote}
                    placeholder="Optional note"
                    disabled={isSubmitting}
                  />
                </>
              ) : null}

              {activeOperation.code === "RI" ? (
                <div style={{ marginTop: 14 }}>
                  <label style={labelStyle}>Receipt Type</label>
                  <select
                    aria-label="Receipt Type"
                    value={receiptType}
                    onChange={(event) =>
                      setReceiptType(event.target.value)
                    }
                    disabled={isSubmitting}
                    style={inputStyle}
                  >
                    <option value="CUSTOMER">Customer Copy</option>
                    <option value="COMPANY">Company Copy</option>
                  </select>
                </div>
              ) : null}

              {activeOperation.code === "RS" ? (
                <div style={{ marginTop: 14 }}>
                  <label style={labelStyle}>Delivery Channel</label>
                  <select
                    aria-label="Delivery Channel"
                    value={channel}
                    onChange={(event) => setChannel(event.target.value)}
                    disabled={isSubmitting}
                    style={inputStyle}
                  >
                    <option value="EMAIL">Email</option>
                    <option value="WHATSAPP">WhatsApp</option>
                  </select>
                </div>
              ) : null}

              {activeOperation.code === "SI" ||
              activeOperation.code === "SR" ? (
                <>
                  <Field
                    label="Quantity"
                    value={quantity}
                    onChange={setQuantity}
                    type="number"
                    min="1"
                    step="1"
                    disabled={isSubmitting}
                  />

                  <Field
                    label="Reference"
                    value={reference}
                    onChange={setReference}
                    disabled={isSubmitting}
                  />
                </>
              ) : null}

              {activeOperation.sensitive ? (
                <Field
                  label="Reason"
                  value={reason}
                  onChange={setReason}
                  disabled={isSubmitting}
                />
              ) : null}

              {activeOperation.requiresConfirmation ? (
                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    marginTop: 18,
                    fontSize: 13,
                    lineHeight: 1.4,
                    cursor: isSubmitting ? "default" : "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) =>
                      setConfirmed(event.target.checked)
                    }
                    disabled={isSubmitting}
                  />
                  <span>
                    I confirm that I want to perform this operation.
                  </span>
                </label>
              ) : null}

              {error ? (
                <div
                  role="alert"
                  style={{
                    marginTop: 16,
                    padding: 12,
                    borderRadius: 8,
                    background: "#fff1f1",
                    color: "#a00000",
                    fontSize: 13,
                    lineHeight: 1.4,
                  }}
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      setError(null);
                    }
                  }}
                >
                  <span>{error}</span>
                  <button type="button" onClick={() => setError(null)} style={{ marginLeft: 10 }}>Dismiss</button>
                </div>
              ) : null}

              {success ? (
                <div
                  role="status"
                  style={{
                    marginTop: 16,
                    padding: 12,
                    borderRadius: 8,
                    background: "#effaf0",
                    color: "#176b24",
                    fontSize: 13,
                    lineHeight: 1.4,
                  }}
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      setSuccess(null);
                    }
                  }}
                >
                  <span>{success}</span>
                  <button type="button" onClick={() => setSuccess(null)} style={{ marginLeft: 10 }}>Dismiss</button>
                </div>
              ) : null}

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: 10,
                  marginTop: 20,
                }}
              >
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  style={{
                    padding: "10px 16px",
                    border: "1px solid #ccc",
                    borderRadius: 7,
                    background: "#fff",
                    cursor: isSubmitting ? "default" : "pointer",
                  }}
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={submit}
                  disabled={isSubmitting}
                  style={{
                    padding: "10px 16px",
                    border: 0,
                    borderRadius: 7,
                    background: "#111",
                    color: "#fff",
                    fontWeight: 700,
                    cursor: isSubmitting ? "default" : "pointer",
                  }}
                >
                  {isSubmitting ? "Processing..." : "Execute"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
