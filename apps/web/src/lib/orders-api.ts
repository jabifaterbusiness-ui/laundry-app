import type {
  CreateOrderInput,
  Order,
  OrderStatus,
  PaginatedResult,
} from "@laundry-app/shared";
import { apiFetch, ApiError, NetworkError } from "./api-client.js";
import {
  enqueueOfflineSyncOperation,
  updateOfflineSyncOperation,
  type OfflineSyncQueueEntry,
} from "./offline-sync-queue.js";

export interface ListOrdersParams {
  page?: number;
  pageSize?: number;
  status?: OrderStatus;
  customerId?: string;
  search?: string;
}

export interface OrderStatusHistoryEntry {
  id: string;
  previousStatus: string | null;
  status: string;
  changedAt: string;
  changedBy: string;
  branchName: string;
  notificationResults?: Array<{
    channel: string;
    status: string;
    deliveryId: string | null;
    error?: string | null;
  }>;
  notificationError?: string | null;
}

export interface EditOrderInput {
  reason: string;
  confirmed: true;
  items: Array<{
    id?: string;
    serviceId: string;
    quantity: number;
    colors: string[];
  }>;
  garmentNote?: string | null;
  internalNote?: string | null;
  expectedReadyAt?: string | null;
  customerAgreement?: string;
}

export interface OfflineOrderSyncContext {
  businessId: string;
  branchId: string;
  actorUserId: string;
}

export type OrderMutationResult =
  | {
      queued: false;
      alreadyApplied?: false;
      order: Order;
    }
  | {
      queued: false;
      alreadyApplied: true;
    }
  | {
      queued: true;
      operation: OfflineSyncQueueEntry;
      message?: string;
    };

export type OrderStatusMutationResult =
  | { queued: false; order: Order }
  | { queued: true; operation: OfflineSyncQueueEntry };

const SYNC_OPERATION_IN_PROGRESS_MESSAGE =
  "Sync operation is already being processed";

interface OrderCreateAcknowledgement {
  operationStatus: "APPLIED" | "CONFLICT" | "REJECTED" | "FAILED";
  operationId: string;
  alreadyApplied?: boolean;
}

type OrderWithSyncOperation = Order & {
  syncOperationId?: string;
};

type OrderCreateResponse = OrderWithSyncOperation | OrderCreateAcknowledgement;

function isOrderCreateAcknowledgement(
  result: OrderCreateResponse,
): result is OrderCreateAcknowledgement {
  return "operationStatus" in result;
}

function canQueueOrderMutation(
  context: OfflineOrderSyncContext,
): boolean {
  return Boolean(
    context.businessId &&
      context.branchId &&
      context.actorUserId,
  );
}

function buildQuery(params: ListOrdersParams): string {
  const query = new URLSearchParams();

  if (params.page) query.set("page", String(params.page));
  if (params.pageSize) query.set("pageSize", String(params.pageSize));
  if (params.status) query.set("status", params.status);
  if (params.customerId) query.set("customerId", params.customerId);
  if (params.search?.trim()) query.set("search", params.search.trim());

  const qs = query.toString();
  return qs ? `?${qs}` : "";
}

export async function listOrders(
  params: ListOrdersParams,
  auth: { accessToken: string | null },
  branchId?: string | null,
): Promise<PaginatedResult<Order>> {
  return apiFetch<PaginatedResult<Order>>(`/orders${buildQuery(params)}`, {
    accessToken: auth.accessToken,
    branchId,
  });
}

export async function listAllOrders(
  params: Omit<ListOrdersParams, "page">,
  auth: { accessToken: string | null },
  branchId?: string | null,
): Promise<Order[]> {
  const first = await listOrders(
    { ...params, page: 1, pageSize: 100 },
    auth,
    branchId,
  );

  const pages = Array.from(
    { length: Math.max(0, first.pagination.totalPages - 1) },
    (_, index) => index + 2,
  );

  const rest = await Promise.all(
    pages.map((page) =>
      listOrders(
        { ...params, page, pageSize: 100 },
        auth,
        branchId,
      ),
    ),
  );

  return [
    ...first.data,
    ...rest.flatMap((result) => result.data),
  ];
}

export async function getOrder(
  id: string,
  auth: { accessToken: string | null },
  branchId?: string | null,
): Promise<Order> {
  return apiFetch<Order>(`/orders/${id}`, {
    accessToken: auth.accessToken,
    branchId,
  });
}

export async function updateOrder(
  id: string,
  input: EditOrderInput,
  auth: { accessToken: string | null },
  branchId?: string | null,
  sensitiveAuthorization?: string | null,
): Promise<Order> {
  return apiFetch<Order>(`/orders/${encodeURIComponent(id)}`, {
    method: "PATCH",
    accessToken: auth.accessToken,
    branchId,
    sensitiveAuthorization,
    body: JSON.stringify(input),
  });
}

export function createOrder(
  input: CreateOrderInput,
  auth: { accessToken: string | null },
  branchId?: string | null,
): Promise<Order>;
export function createOrder(
  input: CreateOrderInput,
  auth: { accessToken: string | null },
  branchId: string | null | undefined,
  idempotencyKey: string,
): Promise<OrderCreateResponse>;
export async function createOrder(
  input: CreateOrderInput,
  auth: { accessToken: string | null },
  branchId?: string | null,
  idempotencyKey?: string,
): Promise<OrderCreateResponse> {
  return apiFetch<OrderCreateResponse>("/orders", {
    method: "POST",
    accessToken: auth.accessToken,
    branchId,
    ...(idempotencyKey
      ? { headers: { "Idempotency-Key": idempotencyKey } }
      : {}),
    body: JSON.stringify(input),
  });
}

export interface PickupPaymentEligibility {
  eligible: boolean;
  outstandingBalance: number | null;
  reason: "NO_VALID_INVOICE" | "OUTSTANDING_BALANCE" | null;
}

export async function getPickupPaymentEligibility(
  id: string,
  auth: { accessToken: string | null },
  branchId?: string | null,
): Promise<PickupPaymentEligibility> {
  return apiFetch<PickupPaymentEligibility>(
    `/orders/${encodeURIComponent(id)}/pickup-eligibility`,
    { accessToken: auth.accessToken, branchId },
  );
}

export async function getOrderStatusHistory(
  id: string,
  auth: { accessToken: string | null },
  branchId?: string | null,
): Promise<OrderStatusHistoryEntry[]> {
  return apiFetch<OrderStatusHistoryEntry[]>(
    `/orders/${encodeURIComponent(id)}/status-history`,
    { accessToken: auth.accessToken, branchId },
  );
}

export async function updateOrderStatus(
  id: string,
  status: OrderStatus,
  auth: { accessToken: string | null },
  branchId?: string | null,
  pickupOverrideReason?: string,
  notificationChoice: "EMAIL" | "WHATSAPP" | "NONE" = "NONE",
): Promise<Order> {
  return apiFetch<Order>(`/orders/${id}/status`, {
    method: "PATCH",
    accessToken: auth.accessToken,
    branchId,
    body: JSON.stringify({
      status,
      ...(pickupOverrideReason?.trim() ? { pickupOverrideReason: pickupOverrideReason.trim() } : {}),
      notificationChoice,
    }),
  });
}

export async function createOrderWithOfflineQueue(
  input: CreateOrderInput,
  auth: { accessToken: string | null },
  syncContext: OfflineOrderSyncContext,
): Promise<OrderMutationResult> {
  if (!canQueueOrderMutation(syncContext)) {
    throw new NetworkError(
      "The current business, branch, and user context is not ready to save this order safely.",
    );
  }

  // Persist the intent before sending. Retries reuse this same operation ID.
  const clientOperationId = crypto.randomUUID();
  const operation = await enqueueOfflineSyncOperation({
    businessId: syncContext.businessId,
    branchId: syncContext.branchId,
    actorUserId: syncContext.actorUserId,
    clientOperationId,
    operationType: "ORDER_CREATE",
    payload: input,
  });

  if (!auth.accessToken) {
    return {
      queued: true,
      operation,
      message:
        "Order saved offline. It will be synchronized after this account signs in online.",
    };
  }

  let response: OrderCreateResponse;

  try {
    response = await createOrder(
      input,
      auth,
      syncContext.branchId,
      clientOperationId,
    );
  } catch (error) {
    const syncOperationInProgress =
      error instanceof ApiError &&
      error.status === 409 &&
      error.message === SYNC_OPERATION_IN_PROGRESS_MESSAGE;
    const uncertainServerFailure =
      error instanceof ApiError && error.status >= 500;

    if (
      error instanceof NetworkError ||
      uncertainServerFailure ||
      syncOperationInProgress
    ) {
      return { queued: true, operation };
    }

    if (error instanceof ApiError && error.status === 409) {
      const message =
        "The server found a permanent conflict for this order operation. Review it before retrying.";
      try {
        await updateOfflineSyncOperation(operation.id!, {
          status: "CONFLICT",
          lastError: message,
        });
      } catch {
        // Retain the original local intent.
      }
      return {
        queued: true,
        operation: { ...operation, status: "CONFLICT" },
        message:
          "The server found a permanent conflict for this order operation. It remains saved for review or recovery.",
      };
    }

    if (error instanceof ApiError) {
      const message =
        "The server rejected this order operation. Review it before retrying.";
      try {
        await updateOfflineSyncOperation(operation.id!, {
          status: "REJECTED",
          lastError: message,
        });
      } catch {
        // Retain the original local intent.
      }
      return {
        queued: true,
        operation: { ...operation, status: "REJECTED" },
        message:
          "The server rejected this order operation. It remains saved for review or recovery.",
      };
    }

    try {
      await updateOfflineSyncOperation(operation.id!, {
        status: "FAILED",
        lastError:
          "The order request did not complete. The saved operation was retained.",
      });
    } catch {
      // Retain the original local intent.
    }
    return {
      queued: true,
      operation,
      message:
        "The order request did not complete. Its saved operation remains available for recovery.",
    };
  }

  if (isOrderCreateAcknowledgement(response)) {
    try {
      await updateOfflineSyncOperation(operation.id!, {
        serverOperationId: response.operationId,
        status: response.operationStatus,
      });
    } catch {
      return {
        queued: true,
        operation,
        message:
          "The server responded, but this browser could not save the confirmation. Do not submit the order again; reconnect to recover the saved operation.",
      };
    }

    if (response.operationStatus === "APPLIED") {
      return { queued: false, alreadyApplied: true };
    }

    return {
      queued: true,
      operation: {
        ...operation,
        serverOperationId: response.operationId,
        status: response.operationStatus,
      },
      message:
        response.operationStatus === "CONFLICT"
          ? "The order operation conflicts with current business data and remains saved for review."
          : response.operationStatus === "REJECTED"
            ? "The server rejected the order operation. It remains saved for review or recovery."
            : "The order operation did not complete. It remains saved for a later retry.",
    };
  }

  try {
    await updateOfflineSyncOperation(operation.id!, {
      ...(response.syncOperationId
        ? { serverOperationId: response.syncOperationId }
        : {}),
      status: "APPLIED",
    });
  } catch {
    return {
      queued: true,
      operation,
      message:
        "The server accepted the order, but this browser could not save its confirmation. Do not submit it again; reconnect and allow synchronization to confirm it.",
    };
  }

  return { queued: false, order: response };
}

export async function updateOrderStatusWithOfflineQueue(
  id: string,
  status: OrderStatus,
  auth: { accessToken: string | null },
  syncContext: OfflineOrderSyncContext,
  pickupOverrideReason?: string,
  notificationChoice: "EMAIL" | "WHATSAPP" | "NONE" = "NONE",
): Promise<OrderStatusMutationResult> {
  if (!auth.accessToken && !canQueueOrderMutation(syncContext)) {
    throw new NetworkError(
      "Offline order storage is not ready for the current account or branch.",
    );
  }

  const queueStatusUpdate = () =>
    enqueueOfflineSyncOperation({
      businessId: syncContext.businessId,
      branchId: syncContext.branchId,
      actorUserId: syncContext.actorUserId,
      clientOperationId: crypto.randomUUID(),
      operationType: "ORDER_UPDATE",
      payload: {
        action: "UPDATE_STATUS",
        orderId: id,
        status,
        ...(pickupOverrideReason?.trim()
          ? { pickupOverrideReason: pickupOverrideReason.trim() }
          : {}),
        notificationChoice,
      },
    });

  if (!auth.accessToken) {
    return {
      queued: true,
      operation: await queueStatusUpdate(),
    };
  }

  try {
    const order = await updateOrderStatus(
      id,
      status,
      auth,
      syncContext.branchId,
      pickupOverrideReason,
      notificationChoice,
    );
    return { queued: false, order };
  } catch (error) {
    if (!(error instanceof NetworkError)) {
      throw error;
    }

    if (!canQueueOrderMutation(syncContext)) {
      throw new NetworkError(
        "The server is unavailable and offline order storage is not ready for the current account or branch.",
      );
    }

    return {
      queued: true,
      operation: await queueStatusUpdate(),
    };
  }
}
