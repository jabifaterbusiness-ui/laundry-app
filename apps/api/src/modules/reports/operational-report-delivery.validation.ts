import { z } from "zod";

export const operationalReportConfigSchema = z.object({
  enabled: z.boolean(),
  dailyEnabled: z.boolean(),
  dailyHour: z.number().int().min(0).max(23),
  dailyMinute: z.number().int().min(0).max(59),
  dailyEmailEnabled: z.boolean(),
  dailyWhatsappEnabled: z.boolean(),
  monthlyEnabled: z.boolean(),
  monthlyDayOfMonth: z.number().int().min(1).max(28),
  monthlyHour: z.number().int().min(0).max(23),
  monthlyMinute: z.number().int().min(0).max(59),
  monthlyEmailEnabled: z.boolean(),
  monthlyWhatsappEnabled: z.boolean(),
  annualEnabled: z.boolean(),
  annualMonth: z.number().int().min(1).max(12),
  annualDayOfMonth: z.number().int().min(1).max(28),
  annualHour: z.number().int().min(0).max(23),
  annualMinute: z.number().int().min(0).max(59),
  annualEmailEnabled: z.boolean(),
  annualWhatsappEnabled: z.boolean(),
}).superRefine((value, ctx) => {
  const schedules = [
    ["daily", value.dailyEnabled, value.dailyEmailEnabled, value.dailyWhatsappEnabled],
    ["monthly", value.monthlyEnabled, value.monthlyEmailEnabled, value.monthlyWhatsappEnabled],
    ["annual", value.annualEnabled, value.annualEmailEnabled, value.annualWhatsappEnabled],
  ] as const;
  for (const [period, active, emailEnabled, whatsappEnabled] of schedules) {
    if (active && !emailEnabled && !whatsappEnabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [period + "EmailEnabled"],
        message: "Enable at least one delivery channel for " + period + " operational reports.",
      });
    }
    if (active && whatsappEnabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [period + "WhatsappEnabled"],
        message: "WhatsApp operational-report delivery is unavailable until an approved staff report template is configured. Use email delivery instead.",
      });
    }
  }
  if (value.enabled && !value.dailyEnabled && !value.monthlyEnabled && !value.annualEnabled) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["enabled"],
      message: "Enable at least one operational-report schedule.",
    });
  }
});

export type OperationalReportConfigInput = z.infer<typeof operationalReportConfigSchema>;
