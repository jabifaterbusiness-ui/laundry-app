
import type {
  OfflineSyncOperationType,
  OfflineSyncStatus,
} from "@prisma/client";
import { Prisma } from "@prisma/client";
import type { OrderStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import { hasPermission } from "../permissions/permissions.service.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { notifyOrderStatus } from "../communications/communications.service.js";
import {
  createCustomer,
  findPossibleDuplicates,
  updateCustomer,
} from "../customers/customers.service.js";
import {
  createOrder,
  getOrderForBusiness,
  transferOrder,
  updateOrderStatus,
} from "../orders/orders.service.js";
import {
  syncPayloadSchema,
  syncOperationTypeSchema,
} from "./sync.validation.js";
import type {
  EnqueueSyncOperationInput,
  ListSyncOperationsInput,
  SyncContext,
} from "./sync.types.js";

const ALLOWED_OPERATION_TYPES = new Set<OfflineSyncOperationType>([
  "ORDER_CREATE",
  "ORDER_UPDATE",
  "CUSTOMER_CREATE",
  "CUSTOMER_UPDATE",
]);

export type SyncRequiredPermission =
  | "orders.create"
  | "orders.update"
  | "orders.change_status"
  | "customers.create"
  | "customers.update";

export function getRequiredPermission(
  operationType: OfflineSyncOperationType,
  payload: unknown,
): SyncRequiredPermission {
  switch (operationType) {
    case "ORDER_CREATE":
      return "orders.create";

    case "CUSTOMER_CREATE":
      return "customers.create";

    case "CUSTOMER_UPDATE":
      return "customers.update";

    case "ORDER_UPDATE": {
      const orderPayload = payload as {
        action: "TRANSFER_CUSTOMER" | "UPDATE_STATUS";
      };

      return orderPayload.action === "UPDATE_STATUS"
        ? "orders.change_status"
        : "orders.update";
    }

    default:
      throw new AppError(
        "Offline operation is not supported",
        422,
      );
  }
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, child]) => [key, canonicalizeJson(child)]),
    );
  }

  return value;
}

function sameJson(a: unknown, b: unknown): boolean {
  return (
    JSON.stringify(canonicalizeJson(a)) ===
    JSON.stringify(canonicalizeJson(b))
  );
}

function assertAllowedOperationType(
  operationType: OfflineSyncOperationType,
): void {
  if (!ALLOWED_OPERATION_TYPES.has(operationType)) {
    throw new AppError(
      "Offline operation is not supported",
      422,
    );
  }
}

function validatePayload(
  operationType: OfflineSyncOperationType,
  payload: unknown,
) {
  const parsed = syncPayloadSchema.safeParse({
    operationType,
    payload,
  });

  if (!parsed.success) {
    throw new AppError(
      "Invalid offline sync operation payload",
      422,
    );
  }

  return parsed.data.payload;
}

async function assertContextBelongsToBusiness(
  businessId: string,
  branchId: string,
  actorUserId: string,
): Promise<void> {
  const [branch, actor] = await Promise.all([
    prisma.branch.findFirst({
      where: {
        id: branchId,
        businessId,
      },
      select: {
        id: true,
      },
    }),

    prisma.user.findFirst({
      where: {
        id: actorUserId,
        businessId,
      },
      select: {
        id: true,
      },
    }),
  ]);

  if (!branch) {
    throw new AppError("Branch is not part of the business context", 403);
  }

  if (!actor) {
    throw new AppError("Actor is not part of the business context", 403);
  }
}

async function resolveDuplicate(
  input: EnqueueSyncOperationInput,
) {
  const existing = await prisma.offlineSyncOperation.findFirst({
    where: {
      businessId: input.context.businessId,
      clientOperationId: input.clientOperationId,
    },
  });

  if (!existing) {
    return null;
  }

  // The idempotency key is unique per business, but an operation must
  // never be disclosed or reused by a different actor or branch.
  if (
    existing.actorUserId !== input.context.actorUserId ||
    existing.branchId !== input.context.branchId
  ) {
    throw new AppError(
      "Client operation ID is already used in this business",
      409,
    );
  }

  const payloadVersion = input.payloadVersion ?? 1;

  if (
    existing.operationType === input.operationType &&
    existing.branchId === input.context.branchId &&
    existing.actorUserId === input.context.actorUserId &&
    existing.payloadVersion === payloadVersion &&
    sameJson(existing.payload, input.payload)
  ) {
    return existing;
  }

  throw new AppError(
    "Client operation ID is already used for a different sync operation",
    409,
  );
}

export async function enqueueSyncOperation(
  input: EnqueueSyncOperationInput,
) {
  const operationType = syncOperationTypeSchema.parse(input.operationType);

  assertAllowedOperationType(operationType);

  const payload = validatePayload(operationType, input.payload);

  const requiredPermission = getRequiredPermission(
    operationType,
    payload,
  );

  const allowed = await hasPermission(
    input.context.actorUserId,
    input.context.businessId,
    input.context.actorRole,
    requiredPermission,
  );

  if (!allowed) {
    throw new AppError(
      "Insufficient permissions for this offline sync operation",
      403,
    );
  }

  if (
    operationType === "ORDER_UPDATE" &&
    (payload as { action?: string; status?: string; pickupOverrideReason?: string }).action === "UPDATE_STATUS" &&
    (payload as { status?: string }).status === "PICKED_UP" &&
    (payload as { pickupOverrideReason?: string }).pickupOverrideReason
  ) {
    const overrideAllowed = await hasPermission(
      input.context.actorUserId,
      input.context.businessId,
      input.context.actorRole,
      "orders.pickup_override",
    );
    if (!overrideAllowed) throw new AppError("Insufficient permissions to authorize an unpaid pickup.", 403);
  }

  await assertContextBelongsToBusiness(
    input.context.businessId,
    input.context.branchId,
    input.context.actorUserId,
  );

  const existing = await resolveDuplicate(input);

  if (existing) {
    return existing;
  }

  const payloadVersion = input.payloadVersion ?? 1;

  try {
    const operation = await prisma.offlineSyncOperation.create({
      data: {
        businessId: input.context.businessId,
        branchId: input.context.branchId,
        actorUserId: input.context.actorUserId,
        clientOperationId: input.clientOperationId,
        operationType,
        payloadVersion,
        payload: payload as Prisma.InputJsonValue,
        status: "PENDING",
        correlationId: input.correlationId ?? null,
      },
    });

    await recordAuditEvent({
      action: "sync.operation_queued",
      entityType: "OfflineSyncOperation",
      entityId: operation.id,
      businessId: input.context.businessId,
      branchId: input.context.branchId,
      actorUserId: input.context.actorUserId,
      correlationId: input.correlationId ?? null,
      metadata: {
        clientOperationId: input.clientOperationId,
        operationType,
        payloadVersion,
      },
    });

    return operation;
  } catch (err) {
    if (
      err !== null &&
      typeof err === "object" &&
      "code" in err &&
      err.code === "P2002"
    ) {
      const duplicate = await resolveDuplicate(input);

      if (duplicate) {
        return duplicate;
      }
    }

    throw err;
  }
}

function getViewPermission(
  operationType: OfflineSyncOperationType,
): "orders.view" | "customers.view" {
  return operationType.startsWith("ORDER_")
    ? "orders.view"
    : "customers.view";
}

export async function getSyncOperation(
  id: string,
  context: SyncContext,
) {
  const operation = await prisma.offlineSyncOperation.findFirst({
    where: {
      id,
      businessId: context.businessId,
      branchId: context.branchId,
      actorUserId: context.actorUserId,
    },
  });

  if (!operation || operation.actorUserId !== context.actorUserId) {
    throw new AppError("Sync operation not found", 404);
  }

  const allowed = await hasPermission(
    context.actorUserId,
    context.businessId,
    context.actorRole,
    getViewPermission(operation.operationType),
  );

  if (!allowed) {
    throw new AppError("Sync operation not found", 404);
  }

  return operation;
}

export async function listSyncOperations(
  input: ListSyncOperationsInput,
) {
  const [canViewOrders, canViewCustomers] = await Promise.all([
    hasPermission(
      input.context.actorUserId,
      input.context.businessId,
      input.context.actorRole,
      "orders.view",
    ),
    hasPermission(
      input.context.actorUserId,
      input.context.businessId,
      input.context.actorRole,
      "customers.view",
    ),
  ]);

  const visibleOperationTypes: OfflineSyncOperationType[] = [
    ...(canViewOrders ? ["ORDER_CREATE", "ORDER_UPDATE"] as const : []),
    ...(canViewCustomers ? ["CUSTOMER_CREATE", "CUSTOMER_UPDATE"] as const : []),
  ];

  if (visibleOperationTypes.length === 0) {
    throw new AppError("Insufficient permissions to view offline sync operations", 403);
  }

  const where = {
    businessId: input.context.businessId,
    branchId: input.context.branchId,
    actorUserId: input.context.actorUserId,
    operationType: { in: visibleOperationTypes },
    ...(input.status !== undefined && {
      status: input.status as OfflineSyncStatus,
    }),
  };

  const [operations, total] = await Promise.all([
    prisma.offlineSyncOperation.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
    }),
    prisma.offlineSyncOperation.count({ where }),
  ]);

  return {
    data: operations,
    pagination: {
      page: input.page,
      pageSize: input.pageSize,
      total,
      totalPages: Math.ceil(total / input.pageSize),
    },
  };
}


const PROCESSING_STALE_AFTER_MS = 5 * 60 * 1000;

export interface ReplaySyncOperationInput {
  context: {
    businessId: string;
    branchId: string;
    actorUserId: string;
    actorRole: SyncContext["actorRole"];
  };
  id: string;
  throwOnFailure?: boolean;
}

function isStaleProcessingOperation(lastAttemptAt: Date | null): boolean {
  if (!lastAttemptAt) return true;
  return Date.now() - lastAttemptAt.getTime() >= PROCESSING_STALE_AFTER_MS;
}

async function claimSyncOperation(
  id: string,
  context: ReplaySyncOperationInput["context"],
) {
  const existing = await prisma.offlineSyncOperation.findFirst({
    where: {
      id,
      businessId: context.businessId,
      branchId: context.branchId,
      actorUserId: context.actorUserId,
    },
  });

  if (!existing) {
    throw new AppError("Sync operation not found", 404);
  }

  if (existing.status === "APPLIED") {
    return { operation: existing, claimed: false };
  }

  if (
    existing.status === "PROCESSING" &&
    !isStaleProcessingOperation(existing.lastAttemptAt)
  ) {
    throw new AppError("Sync operation is already being processed", 409);
  }

  if (
    existing.status !== "PENDING" &&
    existing.status !== "PROCESSING" &&
    existing.status !== "FAILED"
  ) {
    throw new AppError(
      "Sync operation cannot be replayed from its current status",
      409,
    );
  }

  const now = new Date();

  const claimed = await prisma.offlineSyncOperation.updateMany({
    where: {
      id: existing.id,
      businessId: context.businessId,
      branchId: context.branchId,
      actorUserId: context.actorUserId,
      ...(existing.status === "PENDING"
        ? { status: "PENDING" }
        : existing.status === "FAILED"
          ? { status: "FAILED" }
          : {
              status: "PROCESSING",
              lastAttemptAt: existing.lastAttemptAt,
            }),
    },
    data: {
      status: "PROCESSING",
      attemptCount: { increment: 1 },
      lastAttemptAt: now,
      lastError: null,
      conflictReason: null,
    },
  });

  if (claimed.count !== 1) {
    throw new AppError("Sync operation is already being processed", 409);
  }

  return {
    operation: await prisma.offlineSyncOperation.findUniqueOrThrow({
      where: { id: existing.id },
    }),
    claimed: true,
  };
}

function getClaimOwnershipWhere(
  operation: Awaited<ReturnType<typeof prisma.offlineSyncOperation.findUniqueOrThrow>>,
  context: ReplaySyncOperationInput["context"],
) {
  return {
    id: operation.id,
    businessId: context.businessId,
    branchId: context.branchId,
    actorUserId: context.actorUserId,
    status: "PROCESSING" as const,
    attemptCount: operation.attemptCount,
    lastAttemptAt: operation.lastAttemptAt,
  };
}

function throwClaimOwnershipLost(): never {
  throw new AppError("Sync operation is already being processed", 409);
}

const DUPLICATE_CUSTOMER_CONFLICT_MESSAGE =
  "A customer with this phone number already exists";

function isDuplicateConflict(error: unknown): boolean {
  return (
    error instanceof AppError &&
    error.statusCode === 409 &&
    error.message === DUPLICATE_CUSTOMER_CONFLICT_MESSAGE
  );
}

async function applySyncOperation(
  operation: Awaited<ReturnType<typeof prisma.offlineSyncOperation.findUniqueOrThrow>>,
  context: ReplaySyncOperationInput["context"],
) {
  const payload = validatePayload(operation.operationType, operation.payload);

  return prisma.$transaction(async (tx) => {
    let result: unknown;

    switch (operation.operationType) {
      case "CUSTOMER_CREATE": {
        const input = payload as {
          name: string;
          phone: string;
          email?: string;
          address?: string;
          notes?: string;
          whatsappOptIn?: boolean;
          whatsappOptInSource?: string;
        };

        const duplicates = await findPossibleDuplicates(
          context.businessId,
          context.branchId,
          context.actorUserId,
          input.phone,
          undefined,
          tx,
        );

        if (duplicates.length > 0) {
          throw new AppError(
            DUPLICATE_CUSTOMER_CONFLICT_MESSAGE,
            409,
          );
        }

        result = await createCustomer(
          {
            businessId: context.businessId,
            branchId: context.branchId,
            name: input.name,
            phone: input.phone,
            ...(input.email !== undefined && { email: input.email }),
            ...(input.address !== undefined && { address: input.address }),
            ...(input.notes !== undefined && { notes: input.notes }),
            ...(input.whatsappOptIn !== undefined && { whatsappOptIn: input.whatsappOptIn }),
            ...(input.whatsappOptInSource !== undefined && { whatsappOptInSource: input.whatsappOptInSource }),
          },
          tx,
        );
        break;
      }

      case "CUSTOMER_UPDATE": {
        const input = payload as {
          customerId: string;
          data: {
            name?: string;
            phone?: string;
            email?: string;
            address?: string;
            notes?: string;
            whatsappOptIn?: boolean;
            whatsappOptInSource?: string;
          };
        };

        if (input.data.phone !== undefined) {
          const duplicates = await findPossibleDuplicates(
            context.businessId,
            context.branchId,
            context.actorUserId,
            input.data.phone,
            input.customerId,
            tx,
          );

          if (duplicates.length > 0) {
            throw new AppError(
              "A customer with this phone number already exists",
              409,
            );
          }
        }

        result = await updateCustomer(
          input.customerId,
          context.businessId,
          context.branchId,
          context.actorUserId,
          input.data,
          tx,
        );
        break;
      }

      case "ORDER_CREATE": {
        const input = payload as {
          customerId: string;
          items: Array<{
            serviceId: string;
            quantity: number;
            colors?: string[];
          }>;
          expectedReadyAt?: string;
          garmentNote?: string;
          internalNote?: string;
          adjustments?: Array<{
            adjustmentId: string;
            scope: "INVOICE" | "ITEMS";
            itemIndexes?: number[];
          }>;
          taxRuleIds?: string[];
        };

        result = await createOrder(
          {
            businessId: context.businessId,
            branchId: context.branchId,
            actorUserId: context.actorUserId,
            customerId: input.customerId,
            items: input.items,
            idempotencyKey: operation.clientOperationId,
            ...(input.expectedReadyAt !== undefined && {
              expectedReadyAt: new Date(input.expectedReadyAt),
            }),
            ...(input.garmentNote !== undefined && {
              garmentNote: input.garmentNote,
            }),
            ...(input.internalNote !== undefined && {
              internalNote: input.internalNote,
            }),
            ...(input.adjustments !== undefined && {
              adjustments: input.adjustments,
            }),
            ...(input.taxRuleIds !== undefined && {
              taxRuleIds: input.taxRuleIds,
            }),
          },
          tx,
        );
        break;
      }

      case "ORDER_UPDATE": {
        const input = payload as
          | {
              action: "TRANSFER_CUSTOMER";
              orderId: string;
              customerId: string;
            }
          | {
              action: "UPDATE_STATUS";
              orderId: string;
              status: OrderStatus;
              pickupOverrideReason?: string;
              notificationChoice: "EMAIL" | "WHATSAPP" | "NONE";
            };

        if (input.action === "TRANSFER_CUSTOMER") {
          result = await transferOrder(
            input.orderId,
            context.businessId,
            context.branchId,
            input.customerId,
            context.actorUserId,
            tx,
          );
        } else {
          result = await updateOrderStatus(
            input.orderId,
            context.businessId,
            context.branchId,
            input.status,
            tx,
            {
              actorUserId: context.actorUserId,
              actorRole: context.actorRole,
              ...(input.pickupOverrideReason ? { pickupOverrideReason: input.pickupOverrideReason } : {}),
              notificationChoice: input.notificationChoice,
            },
          );
        }
        break;
      }
    }

    const processedAt = new Date();
    const appliedClaim = await tx.offlineSyncOperation.updateMany({
      where: getClaimOwnershipWhere(operation, context),
      data: {
        status: "APPLIED",
        ...(result !== null &&
          typeof result === "object" &&
          "id" in result &&
          typeof result.id === "string" && { resultId: result.id }),
        processedAt,
        lastError: null,
        conflictReason: null,
      },
    });

    if (appliedClaim.count !== 1) throwClaimOwnershipLost();

    const applied = {
      ...operation,
      status: "APPLIED" as const,
      ...(result !== null &&
        typeof result === "object" &&
        "id" in result &&
        typeof result.id === "string" && { resultId: result.id }),
      processedAt,
      lastError: null,
      conflictReason: null,
    };

    return { operation: applied, result };
  }, { isolationLevel: "Serializable" });
}

export async function replaySyncOperation(
  input: ReplaySyncOperationInput,
) {
  const operationType = await prisma.offlineSyncOperation.findFirst({
    where: {
      id: input.id,
      businessId: input.context.businessId,
      branchId: input.context.branchId,
      actorUserId: input.context.actorUserId,
    },
    select: {
      actorUserId: true,
      operationType: true,
      payload: true,
      status: true,
    },
  });

  if (!operationType) {
    throw new AppError("Sync operation not found", 404);
  }

  if (operationType.actorUserId !== input.context.actorUserId) {
    throw new AppError("Sync operation not found", 404);
  }

  const payload = validatePayload(
    operationType.operationType,
    operationType.payload,
  );
  const requiredPermission = getRequiredPermission(
    operationType.operationType,
    payload,
  );

  const allowed = await hasPermission(
    input.context.actorUserId,
    input.context.businessId,
    input.context.actorRole,
    requiredPermission,
  );

  if (!allowed) {
    throw new AppError(
      "Insufficient permissions to replay this offline sync operation",
      403,
    );
  }

  if (
    operationType.operationType === "ORDER_UPDATE" &&
    (payload as { action?: string; status?: string; pickupOverrideReason?: string }).action === "UPDATE_STATUS" &&
    (payload as { status?: string }).status === "PICKED_UP" &&
    (payload as { pickupOverrideReason?: string }).pickupOverrideReason
  ) {
    const overrideAllowed = await hasPermission(
      input.context.actorUserId,
      input.context.businessId,
      input.context.actorRole,
      "orders.pickup_override",
    );
    if (!overrideAllowed) throw new AppError("Insufficient permissions to authorize an unpaid pickup.", 403);
  }
  if (operationType.status === "APPLIED") {
    const appliedOperation = await prisma.offlineSyncOperation.findFirst({
      where: {
        id: input.id,
        businessId: input.context.businessId,
        branchId: input.context.branchId,
        actorUserId: input.context.actorUserId,
      },
    });
    if (!appliedOperation) throw new AppError("Sync operation not found", 404);
    return {
      status: "APPLIED" as const,
      operation: appliedOperation,
      ...(appliedOperation.operationType === "ORDER_CREATE" &&
        appliedOperation.resultId && {
          result: await getOrderForBusiness(
            appliedOperation.resultId,
            input.context.businessId,
            input.context.branchId,
            input.context.actorUserId,
          ),
        }),
      alreadyApplied: true,
    };
  }

  if (operationType.status === "CONFLICT" || operationType.status === "REJECTED") {
    const terminalOperation = await prisma.offlineSyncOperation.findFirst({
      where: {
        id: input.id,
        businessId: input.context.businessId,
        branchId: input.context.branchId,
        actorUserId: input.context.actorUserId,
      },
    });
    if (!terminalOperation) throw new AppError("Sync operation not found", 404);

    if (input.throwOnFailure) {
      if (operationType.status === "CONFLICT") {
        throw new AppError(
          terminalOperation.conflictReason ?? "Sync operation conflicts with an existing operation",
          409,
        );
      }
      throw new AppError(terminalOperation.lastError ?? "Sync operation was rejected", 404);
    }

    return { status: operationType.status, operation: terminalOperation };
  }

  const claim = await claimSyncOperation(input.id, input.context);

  if (!claim.claimed) {
    const appliedOperation = await prisma.offlineSyncOperation.findFirst({
      where: {
        id: input.id,
        businessId: input.context.businessId,
        branchId: input.context.branchId,
        actorUserId: input.context.actorUserId,
      },
    });

    if (!appliedOperation) {
      throw new AppError("Sync operation not found", 404);
    }

    const viewAllowed = await hasPermission(
      input.context.actorUserId,
      input.context.businessId,
      input.context.actorRole,
      getViewPermission(operationType.operationType),
    );

    if (!viewAllowed) {
      throw new AppError("Sync operation not found", 404);
    }

    return {
      status: "APPLIED" as const,
      operation: appliedOperation,
      ...(appliedOperation.operationType === "ORDER_CREATE" &&
        appliedOperation.resultId && {
          result: await getOrderForBusiness(
            appliedOperation.resultId,
            input.context.businessId,
            input.context.branchId,
            input.context.actorUserId,
          ),
        }),
      alreadyApplied: true,
    };
  }

  try {
    const applied = await applySyncOperation(
      claim.operation,
      input.context,
    );
    let result = applied.result;
    if (operationType.operationType === "ORDER_UPDATE" && (payload as { action?: string }).action === "UPDATE_STATUS") {
      const statusInput = payload as { action: string; orderId: string; status: OrderStatus; notificationChoice: "EMAIL" | "WHATSAPP" | "NONE" };
      let notificationResults: Awaited<ReturnType<typeof notifyOrderStatus>> = [];
      let notificationError: string | undefined;
      if (statusInput.notificationChoice !== "NONE") {
        try {
          notificationResults = await notifyOrderStatus({
            orderId: statusInput.orderId,
            businessId: input.context.businessId,
            branchId: input.context.branchId,
            status: statusInput.status,
            channelOverride: statusInput.notificationChoice,
          });
        } catch {
          notificationError = "Notification processing failed. Check Delivery History for details.";
        }
      }
      result = { ...(result as Record<string, unknown>), notificationChoice: statusInput.notificationChoice, notificationResults, ...(notificationError ? { notificationError } : {}) };
    }

    await recordAuditEvent({
      action: "sync.operation_applied",
      entityType: "OfflineSyncOperation",
      entityId: applied.operation.id,
      businessId: input.context.businessId,
      branchId: input.context.branchId,
      actorUserId: input.context.actorUserId,
      correlationId: applied.operation.correlationId,
      metadata: {
        clientOperationId: applied.operation.clientOperationId,
        operationType: applied.operation.operationType,
        attemptCount: applied.operation.attemptCount,
      },
    });

    return {
      status: "APPLIED" as const,
      operation: applied.operation,
      result,
    };
  } catch (error) {
    if (isDuplicateConflict(error)) {
      const conflictClaim = await prisma.offlineSyncOperation.updateMany({
        where: getClaimOwnershipWhere(claim.operation, input.context),
        data: {
          status: "CONFLICT",
          conflictReason:
            error instanceof AppError ? error.message : "Sync conflict",
          lastError: null,
        },
      });

      if (conflictClaim.count !== 1) throwClaimOwnershipLost();

      const conflict = {
        ...claim.operation,
        status: "CONFLICT" as const,
        conflictReason:
          error instanceof AppError ? error.message : "Sync conflict",
        lastError: null,
      };

      await recordAuditEvent({
        action: "sync.operation_conflict",
        entityType: "OfflineSyncOperation",
        entityId: conflict.id,
        businessId: input.context.businessId,
        branchId: input.context.branchId,
        actorUserId: input.context.actorUserId,
        correlationId: conflict.correlationId,
        metadata: {
          clientOperationId: conflict.clientOperationId,
          operationType: conflict.operationType,
          reason: conflict.conflictReason,
        },
      });

      if (input.throwOnFailure) throw error;

      return {
        status: "CONFLICT" as const,
        operation: conflict,
      };
    }

    if (error instanceof AppError && error.statusCode === 404) {
      const rejectedClaim = await prisma.offlineSyncOperation.updateMany({
        where: getClaimOwnershipWhere(claim.operation, input.context),
        data: {
          status: "REJECTED",
          lastError: error.message,
        },
      });

      if (rejectedClaim.count !== 1) throwClaimOwnershipLost();

      const rejected = {
        ...claim.operation,
        status: "REJECTED" as const,
        lastError: error.message,
      };

      await recordAuditEvent({
        action: "sync.operation_rejected",
        entityType: "OfflineSyncOperation",
        entityId: rejected.id,
        businessId: input.context.businessId,
        branchId: input.context.branchId,
        actorUserId: input.context.actorUserId,
        correlationId: rejected.correlationId,
        metadata: {
          clientOperationId: rejected.clientOperationId,
          operationType: rejected.operationType,
          reason: rejected.lastError,
        },
      });

      if (input.throwOnFailure) throw error;

      return {
        status: "REJECTED" as const,
        operation: rejected,
      };
    }

    const failedClaim = await prisma.offlineSyncOperation.updateMany({
      where: getClaimOwnershipWhere(claim.operation, input.context),
      data: {
        status: "FAILED",
        lastError:
          error instanceof Error ? error.message : "Offline sync replay failed",
      },
    });

    if (failedClaim.count !== 1) throwClaimOwnershipLost();

    const failed = {
      ...claim.operation,
      status: "FAILED" as const,
      lastError:
        error instanceof Error ? error.message : "Offline sync replay failed",
    };

    await recordAuditEvent({
      action: "sync.operation_failed",
      entityType: "OfflineSyncOperation",
      entityId: failed.id,
      businessId: input.context.businessId,
      branchId: input.context.branchId,
      actorUserId: input.context.actorUserId,
      correlationId: failed.correlationId,
      metadata: {
        clientOperationId: failed.clientOperationId,
        operationType: failed.operationType,
        reason: failed.lastError,
      },
    });

    if (input.throwOnFailure) throw error;

    return {
      status: "FAILED" as const,
      operation: failed,
    };
  }
}
