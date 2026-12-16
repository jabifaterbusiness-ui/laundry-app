import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { gunzipSync, gzipSync } from "node:zlib";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import { decryptBackupData, encryptBackupData } from "./backup-crypto.service.js";

type JsonRecord = Record<string, unknown>;
type BranchBackupRecords = Record<string, JsonRecord[]>;
type BranchBackupPayload = {
  format: "laundry-branch-backup";
  version: 1;
  exportedAt: string;
  businessId: string;
  branchId: string;
  branch: JsonRecord;
  records: BranchBackupRecords;
};
type Delegate = {
  findMany(args: unknown): Promise<unknown[]>;
  findUnique(args: unknown): Promise<unknown | null>;
  create(args: unknown): Promise<unknown>;
  update(args: unknown): Promise<unknown>;
};

function delegate(client: unknown, model: string): Delegate {
  const value = (client as Record<string, unknown>)[model];
  if (!value || typeof value !== "object") throw new AppError("A branch backup data model is unavailable.", 503);
  return value as Delegate;
}
function jsonRecord(value: unknown): JsonRecord {
  return JSON.parse(JSON.stringify(value)) as JsonRecord;
}
function hydrateWhere(template: JsonRecord, businessId: string, branchId: string): JsonRecord {
  const encoded = JSON.stringify(template)
    .replaceAll('"__BUSINESS__"', JSON.stringify(businessId))
    .replaceAll('"__BRANCH__"', JSON.stringify(branchId));
  return JSON.parse(encoded) as JsonRecord;
}

const BRANCH_QUERIES: Array<[string, string, JsonRecord]> = [
  ["userBranches", "userBranch", { branchId: "__BRANCH__" }],
  ["auditLogs", "auditLog", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["customers", "customer", { businessId: "__BUSINESS__", ownerBranchId: "__BRANCH__" }],
  ["customerStatusHistory", "customerStatusHistory", { businessId: "__BUSINESS__", customer: { ownerBranchId: "__BRANCH__" } }],
  ["services", "service", { businessId: "__BUSINESS__", ownerBranchId: "__BRANCH__" }],
  ["orders", "order", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["orderItems", "orderItem", { order: { businessId: "__BUSINESS__", branchId: "__BRANCH__" } }],
  ["garments", "garment", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["invoices", "invoice", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["invoiceItems", "invoiceItem", { invoice: { businessId: "__BUSINESS__", branchId: "__BRANCH__" } }],
  ["invoiceHistory", "invoiceHistory", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["payments", "payment", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["customerAccounts", "customerAccount", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["customerAccountTransactions", "customerAccountTransaction", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["inventoryItems", "inventoryItem", { businessId: "__BUSINESS__", ownerBranchId: "__BRANCH__" }],
  ["inventoryStock", "inventoryStock", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["inventoryMovements", "inventoryMovement", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["inventoryStocktakes", "inventoryStocktake", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["inventoryStocktakeLines", "inventoryStocktakeLine", { stocktake: { businessId: "__BUSINESS__", branchId: "__BRANCH__" } }],
  ["inventoryReservations", "inventoryReservation", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["inventoryPurchaseOrders", "inventoryPurchaseOrder", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["inventoryPurchaseOrderLines", "inventoryPurchaseOrderLine", { purchaseOrder: { businessId: "__BUSINESS__", branchId: "__BRANCH__" } }],
  ["inventoryGoodsReceipts", "inventoryGoodsReceipt", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["inventoryGoodsReceiptLines", "inventoryGoodsReceiptLine", { goodsReceipt: { businessId: "__BUSINESS__", branchId: "__BRANCH__" } }],
  ["expenses", "expense", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["employeeCompensation", "employeeCompensation", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["payrollPeriods", "payrollPeriod", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["payrollRecords", "payrollRecord", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["payrollDeductions", "payrollDeduction", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["payrollPayments", "payrollPayment", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["ious", "iOU", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["loans", "loan", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["financialRepayments", "financialRepayment", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["priceAdjustments", "priceAdjustment", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["taxRules", "taxRule", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["customerServicePrices", "customerServicePrice", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
  ["offlineSyncOperations", "offlineSyncOperation", { businessId: "__BUSINESS__", branchId: "__BRANCH__", status: { in: ["APPLIED", "CONFLICT", "REJECTED", "FAILED"] } }],
  ["operationalReportDeliveries", "operationalReportDelivery", { businessId: "__BUSINESS__", branchId: "__BRANCH__" }],
];

async function buildBranchPayload(businessId: string, branchId: string): Promise<BranchBackupPayload> {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, businessId },
    select: {
      id: true, businessId: true, name: true, address: true,
      orderReadyTimeFormat: true, defaultOrderReadyTime: true, isActive: true,
      staffAccessWindowEnabled: true, staffAccessStartTime: true, staffAccessEndTime: true,
      createdAt: true, updatedAt: true,
    },
  });
  if (!branch) throw new AppError("Branch not found.", 404);
  const entries = await Promise.all(BRANCH_QUERIES.map(async ([key, model, template]) => {
    const rows = await delegate(prisma, model).findMany({ where: hydrateWhere(template, businessId, branchId) });
    return [key, rows.map(jsonRecord)] as const;
  }));
  return {
    format: "laundry-branch-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    businessId,
    branchId,
    branch: jsonRecord(branch),
    records: Object.fromEntries(entries) as BranchBackupRecords,
  };
}

export async function exportBranchBackup(businessId: string, branchId: string) {
  const payload = await buildBranchPayload(businessId, branchId);
  const compressed = gzipSync(Buffer.from(JSON.stringify(payload), "utf8"), { level: 9 });
  const encrypted = encryptBackupData(compressed, { businessId: `${businessId}:branch:${branchId}`, purpose: "artifact" });
  return {
    encrypted,
    checksumSha256: createHash("sha256").update(encrypted).digest("hex"),
    sizeBytes: encrypted.length,
    counts: Object.fromEntries(Object.entries(payload.records).map(([key, rows]) => [key, rows.length])),
  };
}

function requiredArray(records: BranchBackupRecords, key: string): JsonRecord[] {
  const value = records[key];
  if (!Array.isArray(value)) throw new AppError("Branch backup is incomplete or invalid.", 422);
  return value;
}
function assertIds(records: JsonRecord[], field: string, allowed: Set<string>, optional = false) {
  for (const record of records) {
    const value = record[field];
    if (optional && (value === null || value === undefined)) continue;
    if (typeof value !== "string" || !allowed.has(value)) {
      throw new AppError("Branch backup references a missing or out-of-scope dependency.", 409);
    }
  }
}
function assertUserReferences(records: BranchBackupRecords, userIds: Set<string>) {
  for (const rows of Object.values(records)) {
    for (const record of rows) {
      for (const [field, value] of Object.entries(record)) {
        if ((field.endsWith("UserId") || field.endsWith("ById") || field === "employeeId") &&
            typeof value === "string" && !userIds.has(value)) {
          throw new AppError("Branch backup references a user outside this business or a user that no longer exists.", 409);
        }
      }
    }
  }
}

async function upsertDirect(
  tx: unknown, model: string, records: JsonRecord[], businessId: string, branchId: string, scopeField = "branchId",
) {
  let created = 0, updated = 0;
  for (const record of records) {
    const id = record.id;
    if (typeof id !== "string" || !id || record[scopeField] !== branchId) {
      throw new AppError("Branch backup contains a record outside the selected branch.", 409);
    }
    if (record.businessId !== undefined && record.businessId !== businessId) {
      throw new AppError("Branch backup contains a record outside this business.", 409);
    }
    const existing = await delegate(tx, model).findUnique({ where: { id } }) as JsonRecord | null;
    if (existing) {
      if ((existing.businessId !== undefined && existing.businessId !== businessId) || existing[scopeField] !== branchId) {
        throw new AppError("Branch restore refused to overwrite a record belonging to another scope.", 409);
      }
      const data = { ...record };
      delete data.id;
      delete data.businessId;
      delete data[scopeField];
      await delegate(tx, model).update({ where: { id }, data });
      updated += 1;
    } else {
      await delegate(tx, model).create({ data: record });
      created += 1;
    }
  }
  return { created, updated };
}

async function upsertUserBranches(tx: unknown, records: JsonRecord[], branchId: string) {
  let created = 0, updated = 0;
  for (const record of records) {
    if (typeof record.userId !== "string" || record.branchId !== branchId) {
      throw new AppError("Branch backup contains an invalid user-to-branch assignment.", 409);
    }
    const userBranch = delegate(tx, "userBranch");
    const existing = await userBranch.findUnique({ where: { userId_branchId: { userId: record.userId, branchId } } }) as JsonRecord | null;
    const data = {
      staffAccessWindowEnabled: record.staffAccessWindowEnabled,
      staffAccessStartTime: record.staffAccessStartTime,
      staffAccessEndTime: record.staffAccessEndTime,
    };
    if (existing) {
      await userBranch.update({ where: { userId_branchId: { userId: record.userId, branchId } }, data });
      updated += 1;
    } else {
      await userBranch.create({ data: { userId: record.userId, branchId, ...data } });
      created += 1;
    }
  }
  return { created, updated };
}

async function upsertChild(
  tx: unknown, model: string, records: JsonRecord[], parentField: string, allowedParents: Set<string>, businessId: string,
){
  let created = 0, updated = 0;
  for (const record of records) {
    const id = record.id, parentId = record[parentField];
    if (record.businessId !== undefined && record.businessId !== businessId) {
      throw new AppError("Branch backup contains a child record outside this business.", 409);
    }
    if (typeof id !== "string" || !id || typeof parentId !== "string" || !allowedParents.has(parentId)) {
      throw new AppError("Branch backup contains a child record outside the selected branch.", 409);
    }
    const existing = await delegate(tx, model).findUnique({ where: { id } }) as JsonRecord | null;
    if (existing) {
      if ((existing.businessId !== undefined && existing.businessId !== businessId) || existing[parentField] !== parentId) {
        throw new AppError("Branch restore refused to overwrite a child record belonging to another scope.", 409);
      }
      const data = { ...record };
      delete data.id;
      delete data.businessId;
      await delegate(tx, model).update({ where: { id }, data });
      updated += 1;
    } else {
      await delegate(tx, model).create({ data: record });
      created += 1;
    }
  }
  return { created, updated };
}

export async function restoreBranchBackup(businessId: string, branchId: string, buffer: Buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 40) throw new AppError("Invalid or unsupported branch backup file.", 422);
  let payload: BranchBackupPayload;
  try {
    const compressed = decryptBackupData(buffer, { businessId: `${businessId}:branch:${branchId}`, purpose: "artifact" });
    payload = JSON.parse(gunzipSync(compressed).toString("utf8")) as BranchBackupPayload;
  } catch {
    throw new AppError("This branch backup cannot be opened for the selected branch. Check the file and branch.", 422);
  }
  if (
    payload?.format !== "laundry-branch-backup" || payload.version !== 1 ||
    payload.businessId !== businessId || payload.branchId !== branchId ||
    payload.branch?.id !== branchId || payload.branch?.businessId !== businessId ||
    !payload.records || typeof payload.records !== "object"
  ) {
    throw new AppError("This backup does not belong to the selected branch and business.", 409);
  }
  const branch = await prisma.branch.findFirst({ where: { id: branchId, businessId }, select: { id: true } });
  if (!branch) throw new AppError("Branch not found.", 404);

  const records = payload.records;
  const get = (key: string) => requiredArray(records, key);
  const [
    users, existingCustomers, existingServices, existingInventoryItems, suppliers,
    existingCustomerAccounts, customerGroups, recipients,
  ] = await Promise.all([
    prisma.user.findMany({ where: { businessId }, select: { id: true } }),
    prisma.customer.findMany({ where: { businessId, OR: [{ ownerBranchId: null }, { ownerBranchId: branchId }] }, select: { id: true } }),
    prisma.service.findMany({ where: { businessId, OR: [{ ownerBranchId: null }, { ownerBranchId: branchId }] }, select: { id: true } }),
    prisma.inventoryItem.findMany({ where: { businessId, OR: [{ ownerBranchId: null }, { ownerBranchId: branchId }] }, select: { id: true } }),
    prisma.inventorySupplier.findMany({ where: { businessId }, select: { id: true } }),
    prisma.customerAccount.findMany({ where: { businessId, OR: [{ branchId: null }, { branchId }] }, select: { id: true } }),
    prisma.customerGroup.findMany({ where: { businessId }, select: { id: true } }),
    prisma.financialStatementRecipient.findMany({ where: { businessId }, select: { id: true } }),
  ]);
  const ids = (rows: Array<{ id: string }>) => new Set(rows.map((row) => row.id));
  const userIds = ids(users), customerIds = ids(existingCustomers), serviceIds = ids(existingServices);
  const inventoryItemIds = ids(existingInventoryItems), supplierIds = ids(suppliers);
  const customerAccountIds = ids(existingCustomerAccounts), customerGroupIds = ids(customerGroups);
  const recipientIds = ids(recipients);
  for (const record of get("customers")) customerIds.add(String(record.id));
  for (const record of get("services")) serviceIds.add(String(record.id));
  for (const record of get("inventoryItems")) inventoryItemIds.add(String(record.id));
  for (const record of get("customerAccounts")) customerAccountIds.add(String(record.id));
  assertUserReferences(records, userIds);
  assertIds(get("customerStatusHistory"), "customerId", customerIds);
  assertIds(get("orders"), "customerId", customerIds);
  assertIds(get("orderItems"), "serviceId", serviceIds);
  assertIds(get("garments"), "orderId", new Set(get("orders").map((r) => String(r.id))));
  assertIds(get("garments"), "orderItemId", new Set(get("orderItems").map((r) => String(r.id))));
  assertIds(get("invoices"), "orderId", new Set(get("orders").map((r) => String(r.id))));
  assertIds(get("invoiceItems"), "invoiceId", new Set(get("invoices").map((r) => String(r.id))));
  assertIds(get("invoiceHistory"), "invoiceId", new Set(get("invoices").map((r) => String(r.id))));
  assertIds(get("invoiceHistory"), "invoiceId", new Set(get("invoices").map((r) => String(r.id))));
  assertIds(get("payments"), "invoiceId", new Set(get("invoices").map((r) => String(r.id))));
  assertIds(get("payments"), "refundOfPaymentId", new Set(get("payments").map((r) => String(r.id))), true);
  assertIds(get("customerAccounts"), "customerId", customerIds);
  assertIds(get("customerAccountTransactions"), "customerAccountId", customerAccountIds);
  assertIds(get("customerAccountTransactions"), "invoiceId", new Set(get("invoices").map((r) => String(r.id))), true);
  assertIds(get("customerAccountTransactions"), "referenceTransactionId", new Set(get("customerAccountTransactions").map((r) => String(r.id))), true);
  assertIds(get("inventoryStock"), "inventoryItemId", inventoryItemIds);
  assertIds(get("inventoryMovements"), "inventoryItemId", inventoryItemIds);
  assertIds(get("inventoryStocktakeLines"), "stocktakeId", new Set(get("inventoryStocktakes").map((r) => String(r.id))));
  assertIds(get("inventoryStocktakeLines"), "inventoryItemId", inventoryItemIds);
  assertIds(get("inventoryReservations"), "inventoryItemId", inventoryItemIds);
  assertIds(get("inventoryPurchaseOrders"), "supplierId", supplierIds);
  assertIds(get("inventoryPurchaseOrderLines"), "purchaseOrderId", new Set(get("inventoryPurchaseOrders").map((r) => String(r.id))));
  assertIds(get("inventoryPurchaseOrderLines"), "inventoryItemId", inventoryItemIds);
  assertIds(get("inventoryGoodsReceipts"), "purchaseOrderId", new Set(get("inventoryPurchaseOrders").map((r) => String(r.id))));
  assertIds(get("inventoryGoodsReceiptLines"), "goodsReceiptId", new Set(get("inventoryGoodsReceipts").map((r) => String(r.id))));
  assertIds(get("inventoryGoodsReceiptLines"), "purchaseOrderLineId", new Set(get("inventoryPurchaseOrderLines").map((r) => String(r.id))));
  assertIds(get("inventoryGoodsReceiptLines"), "inventoryItemId", inventoryItemIds);
  assertIds(get("payrollRecords"), "payrollPeriodId", new Set(get("payrollPeriods").map((r) => String(r.id))));
  assertIds(get("payrollRecords"), "employeeId", userIds);
  assertIds(get("employeeCompensation"), "employeeId", userIds);
  assertIds(get("ious"), "employeeId", userIds);
  assertIds(get("loans"), "employeeId", userIds);
  assertIds(get("payrollDeductions"), "payrollRecordId", new Set(get("payrollRecords").map((r) => String(r.id))));
  assertIds(get("payrollDeductions"), "iouId", new Set(get("ious").map((r) => String(r.id))), true);
  assertIds(get("payrollDeductions"), "loanId", new Set(get("loans").map((r) => String(r.id))), true);
  assertIds(get("payrollPayments"), "payrollRecordId", new Set(get("payrollRecords").map((r) => String(r.id))));
  assertIds(get("payrollPayments"), "employeeId", userIds);
  assertIds(get("financialRepayments"), "employeeId", userIds);
  assertIds(get("financialRepayments"), "iouId", new Set(get("ious").map((r) => String(r.id))), true);
  assertIds(get("financialRepayments"), "loanId", new Set(get("loans").map((r) => String(r.id))), true);
  assertIds(get("priceAdjustments"), "customerId", customerIds, true);
  assertIds(get("priceAdjustments"), "groupId", customerGroupIds, true);
  assertIds(get("customerServicePrices"), "customerId", customerIds);
  assertIds(get("customerServicePrices"), "serviceId", serviceIds);
  assertIds(get("operationalReportDeliveries"), "recipientId", recipientIds);
  assertIds(get("offlineSyncOperations"), "resultId", new Set(get("orders").map((r) => String(r.id))), true);

  const result = await prisma.$transaction(async (tx) => {
    const summary = { created: 0, updated: 0 };
    const branchData = payload.branch;
    await tx.branch.update({
      where: { id: branchId },
      data: {
        name: branchData.name,
        address: branchData.address,
        orderReadyTimeFormat: branchData.orderReadyTimeFormat,
        defaultOrderReadyTime: branchData.defaultOrderReadyTime,
        isActive: branchData.isActive,
        staffAccessWindowEnabled: branchData.staffAccessWindowEnabled,
        staffAccessStartTime: branchData.staffAccessStartTime,
        staffAccessEndTime: branchData.staffAccessEndTime,
      } as Prisma.BranchUncheckedUpdateInput,
    });
    const apply = async (model: string, key: string, scopeField = "branchId") => {
      const outcome = await upsertDirect(tx, model, get(key), businessId, branchId, scopeField);
      summary.created += outcome.created; summary.updated += outcome.updated;
    };
    const applyChild = async (model: string, key: string, parentField: string, parentKey: string) => {
      const outcome = await upsertChild(tx, model, get(key), parentField, new Set(get(parentKey).map((r) => String(r.id))), businessId);
      summary.created += outcome.created; summary.updated += outcome.updated;
    };
    const applyPayments = async (rows: JsonRecord[]) => {
      for (const row of rows) {
        const outcome = await upsertDirect(tx, "payment", [row], businessId, branchId);
        summary.created += outcome.created; summary.updated += outcome.updated;
      }
    };

    await apply("customer", "customers", "ownerBranchId");
    await apply("service", "services", "ownerBranchId");
    await apply("inventoryItem", "inventoryItems", "ownerBranchId");
    const membershipOutcome = await upsertUserBranches(tx, get("userBranches"), branchId);
    summary.created += membershipOutcome.created; summary.updated += membershipOutcome.updated;
    await applyChild("customerStatusHistory", "customerStatusHistory", "customerId", "customers");
    await apply("order", "orders");
    await applyChild("orderItem", "orderItems", "orderId", "orders");
    await apply("garment", "garments");
    await apply("invoice", "invoices");
    await applyChild("invoiceItem", "invoiceItems", "invoiceId", "invoices");
    await apply("invoiceHistory", "invoiceHistory");
    await apply("customerAccount", "customerAccounts");
    await apply("customerAccountTransaction", "customerAccountTransactions");
    await applyPayments(get("payments").filter((row) => !row.refundOfPaymentId));
    await applyPayments(get("payments").filter((row) => Boolean(row.refundOfPaymentId)));
    await apply("inventoryStock", "inventoryStock");
    await apply("inventoryMovement", "inventoryMovements");
    await apply("inventoryStocktake", "inventoryStocktakes");
    await applyChild("inventoryStocktakeLine", "inventoryStocktakeLines", "stocktakeId", "inventoryStocktakes");
    await apply("inventoryReservation", "inventoryReservations");
    await apply("inventoryPurchaseOrder", "inventoryPurchaseOrders");
    await applyChild("inventoryPurchaseOrderLine", "inventoryPurchaseOrderLines", "purchaseOrderId", "inventoryPurchaseOrders");
    await apply("inventoryGoodsReceipt", "inventoryGoodsReceipts");
    await applyChild("inventoryGoodsReceiptLine", "inventoryGoodsReceiptLines", "goodsReceiptId", "inventoryGoodsReceipts");
    await apply("expense", "expenses");
    await apply("employeeCompensation", "employeeCompensation");
    await apply("payrollPeriod", "payrollPeriods");
    await apply("payrollRecord", "payrollRecords");
    await apply("iOU", "ious");
    await apply("loan", "loans");
    await apply("payrollDeduction", "payrollDeductions");
    await apply("payrollPayment", "payrollPayments");
    await apply("financialRepayment", "financialRepayments");
    await apply("priceAdjustment", "priceAdjustments");
    await apply("taxRule", "taxRules");
    await apply("customerServicePrice", "customerServicePrices");
    await apply("offlineSyncOperation", "offlineSyncOperations");
    await apply("operationalReportDelivery", "operationalReportDeliveries");
    await apply("auditLog", "auditLogs");
    return summary;
  }, { timeout: 120_000, maxWait: 10_000 });

  return {
    ...result,
    counts: Object.fromEntries(Object.entries(records).map(([key, rows]) => [key, rows.length])),
  };
}

export const __branchBackupTestHooks = { buildBranchPayload, upsertDirect, upsertChild, upsertUserBranches, hydrateWhere };
