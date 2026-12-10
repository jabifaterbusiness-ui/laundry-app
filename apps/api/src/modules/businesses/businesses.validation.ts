import { z } from "zod";

export const updateBusinessBrandingSchema = z
  .object({
    receiptPrimaryColor: z
      .string()
      .trim()
      .regex(/^#[0-9A-Fa-f]{6}$/, "Must be a valid 6-digit hex color")
      .nullable()
      .optional(),

    receiptAccentColor: z
      .string()
      .trim()
      .regex(/^#[0-9A-Fa-f]{6}$/, "Must be a valid 6-digit hex color")
      .nullable()
      .optional(),

    receiptBackgroundColor: z
      .string()
      .trim()
      .regex(/^#[0-9A-Fa-f]{6}$/, "Must be a valid 6-digit hex color")
      .nullable()
      .optional(),

    receiptTextColor: z
      .string()
      .trim()
      .regex(/^#[0-9A-Fa-f]{6}$/, "Must be a valid 6-digit hex color")
      .nullable()
      .optional(),

    receiptHeaderStyle: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .nullable()
      .optional(),

    defaultCustomerAgreement: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .optional(),
  })
  .strict();

const businessLocalTimeSchema = z.string().regex(
  /^([01][0-9]|2[0-3]):[0-5][0-9]$/,
  "Time must use 24-hour HH:MM format",
);

export const updateBusinessSecuritySettingsSchema = z.object({
  sessionInactivityTimeoutMinutes: z.number().int().min(1).max(60).optional(),
  staffLoginRestrictionEnabled: z.boolean().optional(),
  staffLoginDefaultLogoutTime: businessLocalTimeSchema.optional(),
  staffLoginDefaultResumeTime: businessLocalTimeSchema.optional(),
}).strict().refine(
  (value) => value.sessionInactivityTimeoutMinutes !== undefined ||
    value.staffLoginRestrictionEnabled !== undefined ||
    value.staffLoginDefaultLogoutTime !== undefined ||
    value.staffLoginDefaultResumeTime !== undefined,
  { message: "At least one security setting must be provided" },
);
