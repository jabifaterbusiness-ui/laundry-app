import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, auditMock } = vi.hoisted(() => ({
  prismaMock: {
    operationalReportConfig: { upsert: vi.fn() },
    whatsAppBusinessConnection: { findUnique: vi.fn() },
  },
  auditMock: { recordAuditEvent: vi.fn() },
}));

vi.mock("../../../src/lib/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../../../src/lib/audit.js", () => ({ recordAuditEvent: auditMock.recordAuditEvent }));
vi.mock("../../../src/middleware/error-handler.js", () => ({
  AppError: class AppError extends Error { statusCode: number; constructor(message: string, statusCode: number) { super(message); this.statusCode = statusCode; } },
}));

import { updateOperationalReportConfig } from "../../../src/modules/reports/operational-report-delivery.service.js";

const input = {
  enabled: true,
  dailyEnabled: true, dailyHour: 8, dailyMinute: 0, dailyEmailEnabled: false, dailyWhatsappEnabled: true,
  monthlyEnabled: false, monthlyDayOfMonth: 1, monthlyHour: 8, monthlyMinute: 0, monthlyEmailEnabled: true, monthlyWhatsappEnabled: false,
  annualEnabled: false, annualMonth: 1, annualDayOfMonth: 1, annualHour: 8, annualMinute: 0, annualEmailEnabled: true, annualWhatsappEnabled: false,
};

describe("operational report WhatsApp configuration", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requires a connected business WhatsApp account and approved staff template", async () => {
    prismaMock.whatsAppBusinessConnection.findUnique.mockResolvedValue(null);
    await expect(updateOperationalReportConfig("business-1", input, "user-1", "corr-1"))
      .rejects.toThrow(/Connect WhatsApp and select an approved staff-report template/);
    expect(prismaMock.operationalReportConfig.upsert).not.toHaveBeenCalled();
  });

  it("saves WhatsApp schedule settings when a staff-report template is configured", async () => {
    prismaMock.whatsAppBusinessConnection.findUnique.mockResolvedValue({
      status: "CONNECTED",
      staffReportTemplateName: "laundry_staff_report",
      staffReportTemplateLanguage: "en",
    });
    prismaMock.operationalReportConfig.upsert.mockResolvedValue({ id: "config-1", businessId: "business-1", ...input });
    await expect(updateOperationalReportConfig("business-1", input, "user-1", "corr-1"))
      .resolves.toMatchObject({ dailyWhatsappEnabled: true });
    expect(prismaMock.operationalReportConfig.upsert).toHaveBeenCalled();
  });
});
