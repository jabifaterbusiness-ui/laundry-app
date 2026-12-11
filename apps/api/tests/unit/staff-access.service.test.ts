import { describe, expect, it } from "vitest";
import { isWithinStaffSchedule, localDateTimeToUtc } from "../../src/modules/auth/staff-access.service.js";

describe("isWithinStaffSchedule", () => {
  const weekday = {
    daysOfWeek: [1, 2, 3, 4, 5],
    startTime: "08:00",
    endTime: "20:00",
    isEnabled: true,
  };

  it("uses the business timezone and inclusive opening/exclusive closing boundary", () => {
    expect(isWithinStaffSchedule(weekday, new Date("2026-12-14T06:59:00.000Z"), "Africa/Lagos")).toBe(false);
    expect(isWithinStaffSchedule(weekday, new Date("2026-12-14T07:00:00.000Z"), "Africa/Lagos")).toBe(true);
    expect(isWithinStaffSchedule(weekday, new Date("2026-12-14T19:59:00.000Z"), "Africa/Lagos")).toBe(true);
    expect(isWithinStaffSchedule(weekday, new Date("2026-12-14T20:00:00.000Z"), "Africa/Lagos")).toBe(false);
  });

  it("keeps overnight access open after midnight based on the start day", () => {
    const overnight = { ...weekday, daysOfWeek: [1], startTime: "20:00", endTime: "08:00" };
    expect(isWithinStaffSchedule(overnight, new Date("2026-12-14T19:30:00.000Z"), "Africa/Lagos")).toBe(true);
    expect(isWithinStaffSchedule(overnight, new Date("2026-12-15T06:59:00.000Z"), "Africa/Lagos")).toBe(true);
    expect(isWithinStaffSchedule(overnight, new Date("2026-12-15T07:00:00.000Z"), "Africa/Lagos")).toBe(false);
  });

  it("handles daylight-saving clock changes using IANA timezone rules", () => {
    const sunday = { ...weekday, daysOfWeek: [0], startTime: "01:00", endTime: "04:00" };
    expect(isWithinStaffSchedule(sunday, new Date("2026-03-08T06:30:00.000Z"), "America/New_York")).toBe(true);
    expect(isWithinStaffSchedule(sunday, new Date("2026-03-08T07:30:00.000Z"), "America/New_York")).toBe(true);
    expect(isWithinStaffSchedule(sunday, new Date("2026-03-08T08:00:00.000Z"), "America/New_York")).toBe(false);
  });

  it("treats a disabled, more-specific schedule as an explicit unrestricted override", () => {
    expect(isWithinStaffSchedule({ ...weekday, isEnabled: false }, new Date("2026-12-14T23:00:00.000Z"), "Africa/Lagos")).toBe(true);
  });
});

describe("localDateTimeToUtc", () => {
  it("converts temporary override times using the business timezone", () => {
    expect(localDateTimeToUtc("2026-12-14T08:00", "Africa/Lagos").toISOString()).toBe("2026-12-14T07:00:00.000Z");
  });

  it("rejects a local time skipped by a daylight-saving transition", () => {
    expect(() => localDateTimeToUtc("2026-03-08T02:30", "America/New_York")).toThrow(/daylight-saving/);
  });

  it("resolves an ambiguous daylight-saving time to the earlier instant", () => {
    expect(localDateTimeToUtc("2026-11-01T01:30", "America/New_York").toISOString()).toBe("2026-11-01T05:30:00.000Z");
  });
});
