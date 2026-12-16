import { z } from "zod";
import { ExpenseCategory } from "@prisma/client";

export const createExpenseSchema = z.object({
  category: z.nativeEnum(ExpenseCategory),
  description: z.string().trim().min(1).max(500),
  amount: z.number().int().positive(),
  incurredAt: z.coerce.date(),
  reference: z.string().trim().max(200).optional(),
  note: z.string().trim().max(1000).optional(),
});

export const rejectExpenseSchema = z.object({
  reason: z.string().trim().max(1000).optional(),
});

export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;

export const listExpensesQuerySchema = z.object({
  category: z.nativeEnum(ExpenseCategory).optional(),
  status: z.enum(["DRAFT", "PENDING", "APPROVED", "REJECTED", "VOID"]).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
}).superRefine((value, ctx) => {
  if (value.from && value.to && value.from > value.to) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Start date must be on or before end date", path: ["to"] });
  }
});
