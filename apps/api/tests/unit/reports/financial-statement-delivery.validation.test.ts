import { describe, expect, it } from "vitest";
import { financialStatementConfigSchema } from "../../../src/modules/reports/financial-statement-delivery.validation.js";

const validConfig = {
  enabled: true,
  dayOfMonth: 1,
  hour: 8,
  minute: 0,
  emailEnabled: true,
  whatsappEnabled: false,
  annualEnabled: false,
  annualMonth: 1,
  annualDayOfMonth: 1,
  annualHour: 8,
  annualMinute: 0,
  annualEmailEnabled: true,
  annualWhatsappEnabled: false,
};

describe("financial statement delivery configuration validation", () => {
  it("accepts monthly and annual schedules without legacy daily fields", () => {
    expect(financialStatementConfigSchema.parse(validConfig)).toMatchObject({
      ...validConfig,
      dailyEnabled: false,
      dailyHour: 8,
      dailyMinute: 0,
      dailyEmailEnabled: true,
      dailyWhatsappEnabled: false,
    });
  });

  it("rejects monthly and annual WhatsApp delivery until approved statement templates exist", () => {
    for (const field of ["whatsappEnabled", "annualWhatsappEnabled"] as const) {
      expect(financialStatementConfigSchema.safeParse({
        ...validConfig,
        [field]: true,
      }).success).toBe(false);
    }
    expect(financialStatementConfigSchema.safeParse(validConfig).success).toBe(true);
  });

  it("requires a delivery channel when annual delivery is enabled", () => {
    expect(financialStatementConfigSchema.safeParse({
      ...validConfig,
      annualEnabled: true,
      annualEmailEnabled: false,
      annualWhatsappEnabled: false,
    }).success).toBe(false);
  });

  it("rejects an annual month or day outside the supported schedule range", () => {
    expect(financialStatementConfigSchema.safeParse({
      ...validConfig,
      annualMonth: 13,
    }).success).toBe(false);
    expect(financialStatementConfigSchema.safeParse({
      ...validConfig,
      annualDayOfMonth: 29,
    }).success).toBe(false);
  });
});
