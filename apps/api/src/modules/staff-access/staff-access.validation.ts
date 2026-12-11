import { z } from "zod";

const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use a valid 24-hour time (HH:mm).");
const nullableTimeSchema = timeSchema.nullable();

function validateWindow(
  value: { enabled: boolean | null; startTime: string | null; endTime: string | null },
  ctx: z.RefinementCtx,
  path: string[],
) {
  if (value.enabled === true) {
    if (!value.startTime || !value.endTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: "Both access start and end times are required when a custom window is enabled.",
      });
      return;
    }
    if (value.startTime === value.endTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: "Access start and end times must be different. An earlier end time means the access window continues overnight.",
      });
    }
  }
}

export const staffAccessPolicyUpdateSchema = z.object({
  business: z.object({
    enabled: z.boolean(),
    startTime: timeSchema,
    endTime: timeSchema,
  }).refine((value) => value.startTime !== value.endTime, {
    message: "Access start and end times must be different. An earlier end time means the access window continues overnight.",
    path: ["endTime"],
  }),
  branch: z.object({
    enabled: z.boolean().nullable(),
    startTime: nullableTimeSchema,
    endTime: nullableTimeSchema,
  }).superRefine((value, ctx) => validateWindow(value, ctx, [])),
  staff: z.array(z.object({
    userId: z.string().uuid(),
    enabled: z.boolean().nullable(),
    startTime: nullableTimeSchema,
    endTime: nullableTimeSchema,
    blockedUntil: z.coerce.date().nullable(),
  }).superRefine((value, ctx) => validateWindow(value, ctx, []))).max(500),
});

export type StaffAccessPolicyUpdateInput = z.infer<typeof staffAccessPolicyUpdateSchema>;
