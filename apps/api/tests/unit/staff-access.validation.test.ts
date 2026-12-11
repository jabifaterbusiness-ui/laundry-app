import { describe, expect, it } from "vitest";
import { staffAccessPolicyUpdateSchema } from "../../src/modules/staff-access/staff-access.validation.js";

const overnightPolicy = {
  business: { enabled: true, startTime: "20:00", endTime: "08:00" },
  branch: { enabled: true, startTime: "21:00", endTime: "08:00" },
  staff: [{
    userId: "11111111-1111-4111-8111-111111111111",
    enabled: true,
    startTime: "22:00",
    endTime: "08:00",
    blockedUntil: null,
  }],
};

describe("staff access policy validation", () => {
  it("accepts overnight business, branch and individual staff windows", () => {
    expect(staffAccessPolicyUpdateSchema.safeParse(overnightPolicy).success).toBe(true);
  });

  it("rejects equal start and end times because they do not define a window", () => {
    expect(staffAccessPolicyUpdateSchema.safeParse({
      ...overnightPolicy,
      business: { enabled: true, startTime: "08:00", endTime: "08:00" },
    }).success).toBe(false);
    expect(staffAccessPolicyUpdateSchema.safeParse({
      ...overnightPolicy,
      branch: { enabled: true, startTime: "08:00", endTime: "08:00" },
    }).success).toBe(false);
    expect(staffAccessPolicyUpdateSchema.safeParse({
      ...overnightPolicy,
      staff: [{ userId: "11111111-1111-4111-8111-111111111111", enabled: true, startTime: "08:00", endTime: "08:00", blockedUntil: null }],
    }).success).toBe(false);
  });
});
