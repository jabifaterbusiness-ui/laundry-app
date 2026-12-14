import { z } from "zod";

export const reportDateRangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
}).refine(
  (data) => !data.from || !data.to || data.from <= data.to,
  {
    message: "The from date must be before or equal to the to date",
    path: ["from"],
  },
);

export type ReportDateRange = z.infer<typeof reportDateRangeSchema>;


export const annualReportYearSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
});

export const operationalReportEmailSchema = z.object({
  recipientEmail: z.string().trim().email(),
  from: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/).optional(),
  to: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/).optional(),
}).refine((value) => Boolean(value.from) === Boolean(value.to), {
  message: "Choose both report dates or leave both blank for all available data.",
  path: ["from"],
}).refine((value) => !value.from || !value.to || value.from <= value.to, {
  message: "The report start date must be before or equal to the end date.",
  path: ["from"],
});

export const annualReportEmailSchema = z.object({
  recipientEmail: z.string().trim().email(),
  year: z.coerce.number().int().min(2000).max(2100),
});
