import { describe, expect, it } from "vitest";
import { operationalReportConfigSchema } from "../../../src/modules/reports/operational-report-delivery.validation.js";

const config = {
  enabled: true,
  dailyEnabled: true,
  dailyHour: 8,
  dailyMinute: 0,
  dailyEmailEnabled: true,
  dailyWhatsappEnabled: false,
  monthlyEnabled: true,
  monthlyDayOfMonth: 1,
  monthlyHour: 8,
  monthlyMinute: 0,
  monthlyEmailEnabled: true,
  monthlyWhatsappEnabled: false,
  annualEnabled: true,
  annualMonth: 1,
  annualDayOfMonth: 1,
  annualHour: 8,
  annualMinute: 0,
  annualEmailEnabled: true,
  annualWhatsappEnabled: false,
};

describe("operationalReportConfigSchema", () => {
  it("accepts independent daily, monthly and annual email schedules", () => {
    expect(operationalReportConfigSchema.parse(config)).toEqual(config);
  });

  it("rejects WhatsApp schedules until an approved staff report template exists", () => {
    const result = operationalReportConfigSchema.safeParse({
      ...config,
      dailyWhatsappEnabled: true,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.join(".") === "dailyWhatsappEnabled")).toBe(true);
    }
  });

  it("requires at least one schedule when the scheduler is enabled", () => {
    const result = operationalReportConfigSchema.safeParse({
      ...config,
      dailyEnabled: false,
      monthlyEnabled: false,
      annualEnabled: false,
    });
    expect(result.success).toBe(false);
  });

  it("validates calendar and clock ranges", () => {
    expect(operationalReportConfigSchema.safeParse({ ...config, monthlyDayOfMonth: 0 }).success).toBe(false);
    expect(operationalReportConfigSchema.safeParse({ ...config, dailyHour: 24 }).success).toBe(false);
    expect(operationalReportConfigSchema.safeParse({ ...config, annualMonth: 13 }).success).toBe(false);
  });
});
