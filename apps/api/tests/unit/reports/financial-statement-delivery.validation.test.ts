import { describe, expect, it } from "vitest";
import { financialStatementConfigSchema } from "../../../src/modules/reports/financial-statement-delivery.validation.js";

const validConfig = {
  enabled: true,
  dayOfMonth: 1,
  hour: 8,
  minute: 0,
  emailEnabled: true,
  whatsappEnabled: false,
  dailyEnabled: false,
  dailyHour: 8,
  dailyMinute: 0,
  dailyEmailEnabled: true,
  dailyWhatsappEnabled: false,
  annualEnabled: false,
  annualMonth: 1,
  annualDayOfMonth: 1,
  annualHour: 8,
  annualMinute: 0,
  annualEmailEnabled: true,
  annualWhatsappEnabled: false,
};

describe("financial statement delivery configuration validation", () => {
  it("accepts independent daily, monthly and annual schedules", () => {
    expect(financialStatementConfigSchema.parse(validConfig)).toEqual(validConfig);
  });

  it("accepts monthly and annual WhatsApp channels when those schedules are enabled", () => {
    expect(financialStatementConfigSchema.safeParse({
      ...validConfig,
      emailEnabled: false,
      whatsappEnabled: true,
      annualEnabled: true,
      annualEmailEnabled: false,
      annualWhatsappEnabled: true,
    }).success).toBe(true);
  });

  it("requires a delivery channel when annual delivery is enabled", () => {
    expect(financialStatementConfigSchema.safeParse({
      ...validConfig,
      annualEnabled: true,
      annualEmailEnabled: false,
      annualWhatsappEnabled: false,
    }).success).toBe(false);
  });

  it("rejects invalid monthly schedule dates and clock values", () => {
    for (const invalid of [
      { dayOfMonth: 0 }, { dayOfMonth: 29 }, { hour: 24 }, { minute: 60 },
    ]) {
      expect(financialStatementConfigSchema.safeParse({ ...validConfig, ...invalid }).success).toBe(false);
    }
  });

  it("requires an email channel for enabled monthly statements when WhatsApp is unavailable", () => {
    expect(financialStatementConfigSchema.safeParse({
      ...validConfig,
      enabled: true,
      emailEnabled: false,
      whatsappEnabled: false,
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
    for (const invalid of [
      { annualMonth: 0 }, { annualDayOfMonth: 0 }, { annualHour: 24 }, { annualMinute: 60 },
    ]) {
      expect(financialStatementConfigSchema.safeParse({ ...validConfig, ...invalid }).success).toBe(false);
    }
  });
});
