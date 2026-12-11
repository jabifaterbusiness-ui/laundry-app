import { z } from "zod";

export const financialStatementConfigSchema = z.object({
  enabled: z.boolean(),
  dayOfMonth: z.number().int().min(1).max(28),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  emailEnabled: z.boolean(),
  whatsappEnabled: z.boolean(),
  dailyEnabled: z.boolean(),
  dailyHour: z.number().int().min(0).max(23),
  dailyMinute: z.number().int().min(0).max(59),
  dailyEmailEnabled: z.boolean(),
  dailyWhatsappEnabled: z.boolean(),
  annualEnabled: z.boolean(),
  annualMonth: z.number().int().min(1).max(12),
  annualDayOfMonth: z.number().int().min(1).max(28),
  annualHour: z.number().int().min(0).max(23),
  annualMinute: z.number().int().min(0).max(59),
  annualEmailEnabled: z.boolean(),
  annualWhatsappEnabled: z.boolean(),
}).superRefine((value, ctx) => {
  const unsupportedWhatsAppChannels = [
    ["whatsappEnabled", value.whatsappEnabled],
    ["dailyWhatsappEnabled", value.dailyWhatsappEnabled],
    ["annualWhatsappEnabled", value.annualWhatsappEnabled],
  ] as const;
  for (const [field, enabled] of unsupportedWhatsAppChannels) {
    if (enabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [field],
        message: "WhatsApp financial-statement delivery is temporarily unavailable until an approved staff statement-template workflow is implemented. Use email delivery instead.",
      });
    }
  }

  if (
    value.enabled &&
    !value.emailEnabled &&
    !value.whatsappEnabled
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["emailEnabled"],
      message: "At least one delivery channel must be enabled when monthly statements are enabled",
    });
  }

  if (
    value.dailyEnabled &&
    !value.dailyEmailEnabled &&
    !value.dailyWhatsappEnabled
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["dailyEmailEnabled"],
      message: "At least one delivery channel must be enabled when daily statements are enabled",
    });
  }

  if (value.annualEnabled && !value.annualEmailEnabled && !value.annualWhatsappEnabled) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["annualEmailEnabled"],
      message: "At least one delivery channel must be enabled when annual statements are enabled",
    });
  }
});

const statementRecipientConsentSourceSchema = z.enum(["USER_VERBAL", "USER_WRITTEN", "USER_WEBSITE"]);

export const createFinancialStatementRecipientSchema = z.object({
  userId: z.string().uuid(),
  whatsappNumber: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "WhatsApp number must use E.164 format").optional(),
  whatsappOptInSource: statementRecipientConsentSourceSchema.optional(),
}).superRefine((value, ctx) => {
  if (value.whatsappNumber && !value.whatsappOptInSource) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["whatsappOptInSource"], message: "Record the recipient's explicit WhatsApp consent before enabling statement delivery." });
  }
  if (!value.whatsappNumber && value.whatsappOptInSource) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["whatsappOptInSource"], message: "A WhatsApp number is required to record recipient consent." });
  }
});

export const updateFinancialStatementRecipientSchema = z.object({
  whatsappNumber: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "WhatsApp number must use E.164 format").nullable().optional(),
  whatsappOptInSource: statementRecipientConsentSourceSchema.optional(),
  enabled: z.boolean().optional(),
});

export const financialStatementRecipientIdParamSchema = z.object({
  recipientId: z.string().uuid(),
});

export type FinancialStatementConfigInput = z.infer<
  typeof financialStatementConfigSchema
>;

export type CreateFinancialStatementRecipientInput = z.infer<
  typeof createFinancialStatementRecipientSchema
>;

export type UpdateFinancialStatementRecipientInput = z.infer<
  typeof updateFinancialStatementRecipientSchema
>;

export const sendCustomFinancialStatementNowSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
