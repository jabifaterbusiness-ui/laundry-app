import { z } from "zod";

const uuidSchema = z.string().uuid();

export const executeQuickOperationSchema = z
  .object({
    code: z.string().trim().min(1).max(10),
    input: z.record(z.string(), z.unknown()).default({}),
    confirmed: z.boolean().default(false),
    reason: z.string().trim().max(1000).optional(),
  })
  .strict();

export const manualUpdateQuickOperationSchema = z
  .object({
    orderId: uuidSchema,
    status: z.enum([
      "RECEIVED",
      "IN_PROGRESS",
      "READY_FOR_PICKUP",
      "PICKED_UP",
      "COMPLETED",
      "CANCELLED",
    ]),
  })
  .strict();

export const transferInvoiceQuickOperationSchema = z
  .object({
    orderId: uuidSchema,
    customerId: uuidSchema,
  })
  .strict();

export const transferCustomerQuickOperationSchema = z
  .object({
    customerId: uuidSchema,
    targetCustomerId: uuidSchema,
  })
  .strict();

export const mergeCustomerQuickOperationSchema = z
  .object({
    customerId: uuidSchema,
    targetCustomerId: uuidSchema,
  })
  .strict();

export const voidPaymentQuickOperationSchema = z
  .object({
    recordReference: z.string().trim().min(1).max(120),
  })
  .strict();

export const reprintInvoiceQuickOperationSchema = z
  .object({
    invoiceId: uuidSchema,
    receiptType: z.enum(["CUSTOMER", "COMPANY"]),
  })
  .strict();

export const resendReceiptQuickOperationSchema = z
  .object({
    invoiceId: uuidSchema,
    channel: z.enum(["EMAIL", "WHATSAPP"]),
  })
  .strict();

export const reconcileQuickOperationSchema = z
  .object({
    invoiceId: uuidSchema,
  })
  .strict();

export const switchOrderQuickOperationSchema = z
  .object({
    orderId: uuidSchema,
  })
  .strict();

export const switchCustomerQuickOperationSchema = z
  .object({
    customerId: uuidSchema,
  })
  .strict();

export const refundPaymentQuickOperationSchema = z
  .object({
    recordReference: z.string().trim().min(1).max(120),
    amount: z.coerce
      .number()
      .int()
      .positive("Refund amount must be a positive whole number"),
    method: z.enum(["CASH", "TRANSFER", "POS"]),
    reference: z
      .string()
      .trim()
      .max(200, "Refund reference is too long")
      .optional(),
    note: z
      .string()
      .trim()
      .max(1000, "Refund note is too long")
      .optional(),
  })
  .strict();

export const stockQuickOperationSchema = z
  .object({
    inventoryItemId: uuidSchema,
    quantity: z.coerce
      .number()
      .int()
      .positive("Quantity must be a positive whole number"),
    reason: z
      .string()
      .trim()
      .max(1000, "Movement reason is too long")
      .optional(),
    reference: z
      .string()
      .trim()
      .max(200, "Movement reference is too long")
      .optional(),
  })
  .strict();
