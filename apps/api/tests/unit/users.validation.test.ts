import { describe, expect, it } from "vitest";
import { createUserSchema, updateUserSchema } from "../../src/modules/users/users.validation.js";

describe("user phone validation", () => {
  const required = { fullName: "A Staff", email: "staff@example.com", password: "password123", role: "Staff", branchIds: [] };

  it("allows creation without a phone number", () => {
    expect(createUserSchema.safeParse(required).success).toBe(true);
  });

  it("accepts common formatted phone numbers and rejects malformed values", () => {
    expect(createUserSchema.safeParse({ ...required, phone: "+234 (801) 234-5678" }).success).toBe(true);
    expect(createUserSchema.safeParse({ ...required, phone: "letters-only" }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...required, phone: "123456" }).success).toBe(false);
  });

  it("allows editing or clearing a phone number", () => {
    expect(updateUserSchema.safeParse({ phone: "080 1234 5678" }).success).toBe(true);
    expect(updateUserSchema.safeParse({ phone: "" }).success).toBe(true);
  });
});

describe("staff login exception validation", () => {
  it("accepts a per-staff logout override and a business-local resume datetime", () => {
    expect(updateUserSchema.safeParse({
      staffLoginLogoutTime: "21:00",
      staffLoginResumeAtLocal: "2026-12-15T08:00",
      staffLoginRestrictionExempt: false,
    }).success).toBe(true);
  });

  it("rejects malformed times and resume datetimes", () => {
    expect(updateUserSchema.safeParse({ staffLoginLogoutTime: "25:00" }).success).toBe(false);
    expect(updateUserSchema.safeParse({ staffLoginResumeAtLocal: "15-12-2026 08:00" }).success).toBe(false);
    expect(updateUserSchema.safeParse({ staffLoginResumeAtLocal: "2026-02-31T08:00" }).success).toBe(false);
  });
});
