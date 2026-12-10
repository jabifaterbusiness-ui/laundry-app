import { describe, expect, it } from "vitest";
import {
  isStaffLoginAllowed,
  STAFF_LOGIN_BLOCKED_MESSAGE,
} from "../../../src/modules/auth/staff-login-access.service.js";

const user = {
  securityRole: "STAFF" as const,
  businessId: "business-1",
  staffLoginLogoutTime: null,
  staffLoginResumeAtLocal: null,
  staffLoginRestrictionExempt: false,
};
const business = {
  timezone: "Africa/Lagos",
  staffLoginRestrictionEnabled: true,
  staffLoginDefaultLogoutTime: "20:00",
  staffLoginDefaultResumeTime: "08:00",
};

describe("staff login access windows", () => {
  it("blocks before the business-local resume time and at/after the logout time", () => {
    expect(isStaffLoginAllowed(user, business, new Date("2026-12-10T06:59:00.000Z"))).toBe(false);
    expect(isStaffLoginAllowed(user, business, new Date("2026-12-10T07:00:00.000Z"))).toBe(true);
    expect(isStaffLoginAllowed(user, business, new Date("2026-12-10T12:59:00.000Z"))).toBe(true);
    expect(isStaffLoginAllowed(user, business, new Date("2026-12-10T19:00:00.000Z"))).toBe(false);
  });

  it("uses the per-staff logout override", () => {
    expect(isStaffLoginAllowed(
      { ...user, staffLoginLogoutTime: "21:00" },
      business,
      new Date("2026-12-10T13:30:00.000Z"),
    )).toBe(true);
    expect(isStaffLoginAllowed(
      { ...user, staffLoginLogoutTime: "21:00" },
      business,
      new Date("2026-12-10T20:00:00.000Z"),
    )).toBe(false);
  });

  it("keeps a staff member blocked until their explicit business-local resume date and time", () => {
    const exception = { ...user, staffLoginResumeAtLocal: "2026-12-15T08:00" };
    expect(isStaffLoginAllowed(exception, business, new Date("2026-12-15T06:59:00.000Z"))).toBe(false);
    expect(isStaffLoginAllowed(exception, business, new Date("2026-12-15T07:00:00.000Z"))).toBe(true);
  });

  it("supports overnight windows and fails closed for equal boundaries", () => {
    const overnight = {
      ...business,
      staffLoginDefaultResumeTime: "20:00",
      staffLoginDefaultLogoutTime: "08:00",
    };
    expect(isStaffLoginAllowed(user, overnight, new Date("2026-12-10T21:00:00.000Z"))).toBe(true);
    expect(isStaffLoginAllowed(user, overnight, new Date("2026-12-10T12:00:00.000Z"))).toBe(false);
    expect(isStaffLoginAllowed(user, {
      ...business,
      staffLoginDefaultResumeTime: "08:00",
      staffLoginDefaultLogoutTime: "08:00",
    }, new Date("2026-12-10T09:00:00.000Z"))).toBe(false);
  });

  it("does not restrict exempt users, management roles, or disabled policies", () => {
    expect(isStaffLoginAllowed({ ...user, staffLoginRestrictionExempt: true }, business)).toBe(true);
    expect(isStaffLoginAllowed({ ...user, securityRole: "BUSINESS_OWNER" }, business)).toBe(true);
    expect(isStaffLoginAllowed(user, { ...business, staffLoginRestrictionEnabled: false })).toBe(true);
  });

  it("uses the required management-facing block message", () => {
    expect(STAFF_LOGIN_BLOCKED_MESSAGE).toBe(
      "You can't login at this time. Please contact your management.",
    );
  });
});
