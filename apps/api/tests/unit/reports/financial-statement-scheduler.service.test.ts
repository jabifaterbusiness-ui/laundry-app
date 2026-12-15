import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, auditMock, loggerMock, generationMock, emailMock, whatsappMock, staffReportMock, templateMock, brandingMock } =
  vi.hoisted(() => ({
    prismaMock: {
      platformConfig: {
        upsert: vi.fn().mockResolvedValue({
          id: "00000000-0000-4000-8000-000000000001",
          allowNewBusinessRegistration: true,
          maintenanceMode: false,
          whatsappMessagingEnabled: true,
          automatedNotificationsEnabled: true,
          offlineSyncEnabled: true,
          version: 1,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        }),
      },
      business: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
      },
      user: {
        findMany: vi.fn(),
      },
      financialStatementRecipient: {
        upsert: vi.fn(),
        findMany: vi.fn(),
      },
      financialStatementDelivery: {
        upsert: vi.fn(),
        update: vi.fn(),
      },
      whatsAppBusinessConnection: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
    },
    auditMock: {
      recordAuditEvent: vi.fn(),
    },
    loggerMock: {
      error: vi.fn(),
      info: vi.fn(),
    },
    generationMock: {
      generateBusinessFinancialStatement: vi.fn(),
    },
    emailMock: {
      sendEmail: vi.fn(),
    },
    whatsappMock: {
      sendWhatsAppReceipt: vi.fn(),
    },
    staffReportMock: {
      sendStaffReportWhatsApp: vi.fn(),
    },
    templateMock: {
      renderFinancialStatementEmail: vi.fn(),
      renderFinancialStatementImage: vi.fn(),
    },
    brandingMock: {
      readBusinessLogo: vi.fn(),
    },
  }));

vi.mock("../../../src/lib/prisma.js", () => ({
  prisma: prismaMock,
}));

vi.mock("../../../src/lib/audit.js", () => ({
  recordAuditEvent: auditMock.recordAuditEvent,
}));

vi.mock("../../../src/lib/logger.js", () => ({
  logger: loggerMock,
}));

vi.mock(
  "../../../src/modules/reports/business-financial-statement.persistence.service.js",
  () => generationMock,
);

vi.mock(
  "../../../src/modules/email/email.service.js",
  () => ({
    ...emailMock,
    EmailDeliveryError: class EmailDeliveryError extends Error {
      retryable: boolean;
      constructor(message: string, retryable: boolean) { super(message); this.retryable = retryable; }
    },
  }),
);

vi.mock(
  "../../../src/modules/invoices/providers/whatsapp.provider.js",
  () => whatsappMock,
);

vi.mock("../../../src/modules/businesses/business-branding.storage.js", () => brandingMock);

vi.mock("../../../src/modules/reports/staff-report-whatsapp-delivery.service.js", () => staffReportMock);

vi.mock(
  "../../../src/modules/reports/templates/financial-statement-email.js",
  () => templateMock,
);

vi.mock(
  "../../../src/modules/reports/templates/financial-statement-image.js",
  () => templateMock,
);

import {
  processAnnualFinancialStatements,
  processDailyFinancialStatements,
  processMonthlyFinancialStatements,
  startFinancialStatementScheduler,
  stopFinancialStatementScheduler,
  sendCustomFinancialStatementNow,
} from "../../../src/modules/reports/financial-statement-scheduler.service.js";
import { EmailDeliveryError } from "../../../src/modules/email/email.service.js";

describe("financial statement scheduler", () => {
  const now = new Date("2026-09-01T07:59:00.000Z");

  const business = {
    id: "business-1",
    name: "Laundry Angel",
    email: "hello@laundryangel.test",
    timezone: "Africa/Lagos",
    currencyCode: "NGN",
    address: "12 Laundry Road",
    phone: "+2348000000000",
    website: "https://laundryangel.test",
    receiptPrimaryColor: "#123456",
    receiptAccentColor: "#e67e22",
    financialStatementConfig: null,
  };

  const statement = {
    id: "statement-1",
  };

  const report = {
    period: {
      from: new Date("2026-08-01T00:00:00.000Z"),
      to: new Date("2026-09-01T00:00:00.000Z"),
    },
    revenue: {
      grossPaymentsReceived: 100000,
      refunds: 5000,
      netRevenue: 95000,
    },
    expenses: {
      explicit: 20000,
      salary: 30000,
      total: 50000,
      byCategory: {
        RENT: 10000,
        UTILITIES: 10000,
        SALARY: 30000,
      },
    },
    profitOrLoss: {
      amount: 45000,
      type: "PROFIT",
    },
    totalOutstandingInvoices: 25000,
    operationalSummary: {
      totalOrders: 12,
      completedOrders: 8,
      cancelledOrders: 2,
      completionRate: 80,
    },
    branchSummary: {},
    detail: {
      invoices: [],
      payments: [],
      outstandingInvoices: [],
      refunds: [],
      recognizedExpenses: [],
      unpaidRecognizedExpenses: [],
      finalizedPayroll: [],
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();

    prismaMock.business.findMany.mockResolvedValue([]);
    prismaMock.business.findUnique.mockResolvedValue(business);
    brandingMock.readBusinessLogo.mockResolvedValue(null);
    prismaMock.user.findMany.mockResolvedValue([]);
    prismaMock.financialStatementRecipient.upsert.mockResolvedValue({
      id: "recipient-1",
    });
    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([]);
    prismaMock.financialStatementDelivery.upsert.mockResolvedValue({
      id: "delivery-1",
      status: "PENDING",
      attemptCount: 0,
      lastAttemptAt: null,
    });
    prismaMock.financialStatementDelivery.update.mockResolvedValue({});
    auditMock.recordAuditEvent.mockResolvedValue(undefined);
    generationMock.generateBusinessFinancialStatement.mockResolvedValue({
      statement,
      report,
    });
    emailMock.sendEmail.mockResolvedValue({ status: "SUBMITTED", id: "email-1" });
    whatsappMock.sendWhatsAppReceipt.mockResolvedValue({ id: "whatsapp-1" });
    staffReportMock.sendStaffReportWhatsApp.mockResolvedValue({ providerMessageId: "whatsapp-statement-1" });
    prismaMock.whatsAppBusinessConnection.findUnique.mockResolvedValue(null);
    templateMock.renderFinancialStatementEmail.mockReturnValue("<html>statement</html>");
    templateMock.renderFinancialStatementImage.mockResolvedValue(
      Buffer.from("statement"),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    stopFinancialStatementScheduler();
  });

  it("delivers a custom-period financial statement to a consented WhatsApp recipient using the approved staff template", async () => {
    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-wa",
        whatsappNumber: "+2348012345678",
        whatsappOptInAt: new Date("2026-08-01T10:00:00.000Z"),
        whatsappOptInSource: "USER_WRITTEN",
        user: { id: "staff-1", email: null, isActive: true },
      },
    ]);
    prismaMock.whatsAppBusinessConnection.findUnique.mockResolvedValue({
      status: "CONNECTED",
      staffReportTemplateName: "laundry_staff_report",
      staffReportTemplateLanguage: "en",
    });

    const result = await sendCustomFinancialStatementNow({
      businessId: "business-1",
      from: "2026-08-01",
      to: "2026-08-31",
      actorUserId: "owner-1",
      correlationId: "corr-wa",
    });

    expect(result).toMatchObject({ recipients: 1, submitted: 1, failed: 0 });
    expect(templateMock.renderFinancialStatementImage).toHaveBeenCalledWith(expect.objectContaining({
      primaryColor: "#123456",
      accentColor: "#e67e22",
    }));
    expect(staffReportMock.sendStaffReportWhatsApp).toHaveBeenCalledWith(expect.objectContaining({
      businessId: "business-1",
      phone: "+2348012345678",
      templateName: "laundry_staff_report",
      language: "en",
      consentRecorded: true,
    }));
    expect(prismaMock.financialStatementDelivery.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "SENT", providerMessageId: "whatsapp-statement-1" }),
    }));
  });

  it("skips custom WhatsApp delivery when platform messaging is disabled", async () => {
    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-wa",
        whatsappNumber: "+2348012345678",
        whatsappOptInAt: new Date("2026-08-01T10:00:00.000Z"),
        whatsappOptInSource: "USER_WRITTEN",
        user: { id: "staff-1", email: null, isActive: true },
      },
    ]);
    prismaMock.whatsAppBusinessConnection.findUnique.mockResolvedValue({
      status: "CONNECTED",
      staffReportTemplateName: "laundry_staff_report",
      staffReportTemplateLanguage: "en",
    });
    prismaMock.platformConfig.upsert.mockResolvedValueOnce({
      id: "00000000-0000-4000-8000-000000000001",
      allowNewBusinessRegistration: true,
      maintenanceMode: false,
      whatsappMessagingEnabled: false,
      automatedNotificationsEnabled: true,
      offlineSyncEnabled: true,
      version: 2,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const result = await sendCustomFinancialStatementNow({
      businessId: "business-1",
      from: "2026-08-01",
      to: "2026-08-31",
      actorUserId: "owner-1",
      correlationId: "corr-wa-disabled",
    });

    expect(result).toMatchObject({ recipients: 1, submitted: 0, failed: 0 });
    expect(templateMock.renderFinancialStatementImage).not.toHaveBeenCalled();
    expect(staffReportMock.sendStaffReportWhatsApp).not.toHaveBeenCalled();
    expect(prismaMock.financialStatementDelivery.upsert).not.toHaveBeenCalled();
  });

  it("emails a custom-period financial statement to enabled recipients using the business timezone", async () => {
    prismaMock.user.findMany.mockResolvedValue([]);
    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-1",
        user: { id: "owner-1", email: "owner@example.com", isActive: true },
      },
    ]);

    const result = await sendCustomFinancialStatementNow({
      businessId: "business-1",
      from: "2026-08-01",
      to: "2026-08-31",
      actorUserId: "owner-1",
      correlationId: "request-1",
    });

    expect(generationMock.generateBusinessFinancialStatement).toHaveBeenCalledWith({
      businessId: "business-1",
      from: new Date("2026-07-31T23:00:00.000Z"),
      to: new Date("2026-08-31T23:00:00.000Z"),
    });
    expect(emailMock.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: "owner@example.com",
      subject: "Laundry Angel — Custom-period Financial Statement — 2026-08-01 to 2026-08-31",
    }));
    expect(result).toEqual({ statementId: "statement-1", recipients: 1, submitted: 1, failed: 0 });
    expect(auditMock.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: "financial_statement.custom_period.delivery_requested",
      actorUserId: "owner-1",
      correlationId: "request-1",
    }));
  });

  it("scans all active businesses", async () => {
    prismaMock.business.findMany.mockResolvedValue([
      business,
      {
        ...business,
        id: "business-2",
        name: "Second Laundry",
      },
    ]);

    const result = await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(result).toEqual({
      businessesScanned: 2,
    });

    expect(prismaMock.business.findMany).toHaveBeenCalledWith({
      where: {
        isActive: true,
      },
      select: expect.any(Object),
    });
  });

  it("uses the default schedule when configuration is missing", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(
      generationMock.generateBusinessFinancialStatement,
    ).toHaveBeenCalledTimes(1);

    const call =
      generationMock.generateBusinessFinancialStatement.mock.calls[0]![0];

    expect(call.businessId).toBe("business-1");
    expect(call.from).toEqual(new Date("2026-07-31T23:00:00.000Z"));
    expect(call.to).toEqual(new Date("2026-08-31T23:00:00.000Z"));
  });

  it("does not process before the configured schedule", async () => {
    prismaMock.business.findMany.mockResolvedValue([
      {
        ...business,
        financialStatementConfig: {
          id: "config-1",
          businessId: "business-1",
          enabled: true,
          dayOfMonth: 5,
          hour: 8,
          minute: 0,
          emailEnabled: true,
          whatsappEnabled: false,
        },
      },
    ]);

    await processMonthlyFinancialStatements(
      new Date("2026-09-05T06:59:00.000Z"),
    );

    expect(
      generationMock.generateBusinessFinancialStatement,
    ).not.toHaveBeenCalled();
  });

  it("does not process a disabled configuration", async () => {
    prismaMock.business.findMany.mockResolvedValue([
      {
        ...business,
        financialStatementConfig: {
          id: "config-1",
          businessId: "business-1",
          enabled: false,
          dayOfMonth: 1,
          hour: 8,
          minute: 0,
          emailEnabled: true,
          whatsappEnabled: false,
        },
      },
    ]);

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(
      generationMock.generateBusinessFinancialStatement,
    ).not.toHaveBeenCalled();
  });

  it("ensures active business owners remain recipients", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);
    prismaMock.user.findMany.mockResolvedValue([
      {
        id: "owner-1",
        email: "owner@example.com",
        fullName: "Owner",
      },
      {
        id: "owner-2",
        email: "owner2@example.com",
        fullName: "Owner Two",
      },
    ]);

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(prismaMock.user.findMany).toHaveBeenCalledWith({
      where: {
        businessId: "business-1",
        securityRole: "BUSINESS_OWNER",
        isActive: true,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
      },
    });

    expect(
      prismaMock.financialStatementRecipient.upsert,
    ).toHaveBeenCalledTimes(2);
  });

  it("delivers email when email delivery is enabled", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);

    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-1",
        whatsappNumber: null,
        user: {
          id: "owner-1",
          email: "owner@example.com",
          fullName: "Owner",
          role: "BUSINESS_OWNER",
          isActive: true,
        },
      },
    ]);

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(emailMock.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "owner@example.com",
        subject:
          "Laundry Angel — Monthly Financial Statement — August 2026",
        html: "<html>statement</html>",
      }),
    );

    expect(whatsappMock.sendWhatsAppReceipt).not.toHaveBeenCalled();

    expect(
      prismaMock.financialStatementDelivery.update,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "delivery-1" },
        data: expect.objectContaining({
          status: "SUBMITTED",
          providerMessageId: "email-1",
        }),
      }),
    );
  });

  it("does not send staff WhatsApp statements until a template is configured", async () => {
    prismaMock.platformConfig.upsert.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000001",
      allowNewBusinessRegistration: true,
      maintenanceMode: false,
      whatsappMessagingEnabled: true,
      automatedNotificationsEnabled: true,
      offlineSyncEnabled: true,
      version: 1,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    prismaMock.business.findMany.mockResolvedValue([
      {
        ...business,
        financialStatementConfig: {
          id: "config-1",
          businessId: "business-1",
          enabled: true,
          dayOfMonth: 1,
          hour: 8,
          minute: 0,
          emailEnabled: false,
          whatsappEnabled: true,
        },
      },
    ]);

    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-1",
        whatsappNumber: "+2348012345678",
        whatsappOptInAt: new Date("2026-08-01T10:00:00.000Z"),
        whatsappOptInSource: "USER_WRITTEN",
        user: {
          id: "owner-1",
          email: "owner@example.com",
          fullName: "Owner",
          role: "BUSINESS_OWNER",
          isActive: true,
        },
      },
    ]);

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(emailMock.sendEmail).not.toHaveBeenCalled();
    expect(whatsappMock.sendWhatsAppReceipt).not.toHaveBeenCalled();
    expect(staffReportMock.sendStaffReportWhatsApp).not.toHaveBeenCalled();
    expect(prismaMock.financialStatementDelivery.upsert).toHaveBeenCalledOnce();
    expect(prismaMock.financialStatementDelivery.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "FAILED", failureReason: "Delivery failed; retry may be attempted." }),
    }));
  });

  it("does not duplicate a pending delivery while its previous attempt is still in progress", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-01T08:10:00.000Z"));

    prismaMock.business.findMany.mockResolvedValue([business]);
    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-1",
        whatsappNumber: null,
        user: {
          id: "owner-1",
          email: "owner@example.com",
          fullName: "Owner",
          role: "BUSINESS_OWNER",
          isActive: true,
        },
      },
    ]);
    prismaMock.financialStatementDelivery.upsert.mockResolvedValue({
      id: "delivery-1",
      status: "PENDING",
      attemptCount: 1,
      lastAttemptAt: new Date("2026-09-01T08:05:00.000Z"),
    });

    await processMonthlyFinancialStatements(new Date("2026-09-01T08:10:00.000Z"));

    expect(emailMock.sendEmail).not.toHaveBeenCalled();
  });

  it("does not resend a delivery already marked SENT", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);

    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-1",
        whatsappNumber: null,
        user: {
          id: "owner-1",
          email: "owner@example.com",
          fullName: "Owner",
          role: "BUSINESS_OWNER",
          isActive: true,
        },
      },
    ]);

    prismaMock.financialStatementDelivery.upsert.mockResolvedValue({
      id: "delivery-1",
      status: "SENT",
      attemptCount: 1,
      lastAttemptAt: new Date("2026-09-01T08:00:00.000Z"),
    });

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:30:00.000Z"),
    );

    expect(emailMock.sendEmail).not.toHaveBeenCalled();
  });

  it("does not retry a failed delivery before 15 minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-01T08:10:00.000Z"));

    prismaMock.business.findMany.mockResolvedValue([business]);

    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-1",
        whatsappNumber: null,
        user: {
          id: "owner-1",
          email: "owner@example.com",
          fullName: "Owner",
          role: "BUSINESS_OWNER",
          isActive: true,
        },
      },
    ]);

    prismaMock.financialStatementDelivery.upsert.mockResolvedValue({
      id: "delivery-1",
      status: "FAILED",
      attemptCount: 1,
      lastAttemptAt: new Date("2026-09-01T08:00:00.000Z"),
      retryable: true,
    });

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:10:00.000Z"),
    );

    expect(emailMock.sendEmail).not.toHaveBeenCalled();
  });

  it("does not retry after five failed attempts", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);

    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-1",
        whatsappNumber: null,
        user: {
          id: "owner-1",
          email: "owner@example.com",
          fullName: "Owner",
          role: "BUSINESS_OWNER",
          isActive: true,
        },
      },
    ]);

    prismaMock.financialStatementDelivery.upsert.mockResolvedValue({
      id: "delivery-1",
      status: "FAILED",
      attemptCount: 5,
      lastAttemptAt: new Date("2026-08-01T08:00:00.000Z"),
      retryable: true,
    });

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(emailMock.sendEmail).not.toHaveBeenCalled();
  });

  it("stores and logs only safe diagnostics when the email provider throws secrets", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);

    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([
      {
        id: "recipient-1",
        whatsappNumber: null,
        user: {
          id: "owner-1",
          email: "owner@example.com",
          fullName: "Owner",
          role: "BUSINESS_OWNER",
          isActive: true,
        },
      },
    ]);

    emailMock.sendEmail.mockRejectedValue(
      new EmailDeliveryError(
        "api_key=fake-key password=fake-password Authorization: Bearer fake-token request=/send?to=owner@example.com",
        true,
      ),
    );

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(
      prismaMock.financialStatementDelivery.update,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "delivery-1" },
        data: expect.objectContaining({
          status: "FAILED",
          failureReason: "Delivery failed; retry may be attempted.",
          retryable: true,
        }),
      }),
    );

    expect(loggerMock.error).toHaveBeenCalled();
    const emittedDiagnostics = JSON.stringify(loggerMock.error.mock.calls);
    expect(emittedDiagnostics).not.toMatch(/fake-key|fake-password|fake-token|owner@example.com|request=\/send/);
  });

  it("uses safe classifications for WhatsApp, per-business, and scheduler failures", async () => {
    const secret = "private request password=business-secret";
    prismaMock.business.findMany.mockRejectedValueOnce(new Error(secret));

    await expect(processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    )).rejects.toThrow(secret);
    expect(loggerMock.error).not.toHaveBeenCalled();

    vi.useFakeTimers();
    prismaMock.business.findMany.mockRejectedValue(new Error(secret));
    startFinancialStatementScheduler();
    await vi.waitFor(() => expect(loggerMock.error).toHaveBeenCalled());
    expect(JSON.stringify(loggerMock.error.mock.calls)).not.toContain(secret);
    expect(loggerMock.error).toHaveBeenCalledWith(
      { errorType: "Error" },
      "Financial statement scheduler failed",
    );
  });

  it("never invokes the customer receipt workflow for legacy staff WhatsApp statement settings", async () => {
    prismaMock.business.findMany.mockResolvedValue([{
      ...business,
      financialStatementConfig: {
        id: "config-1", businessId: "business-1", enabled: true,
        dayOfMonth: 1, hour: 8, minute: 0, emailEnabled: false,
        whatsappEnabled: true, dailyEnabled: false, dailyHour: 8,
        dailyMinute: 0, dailyEmailEnabled: false, dailyWhatsappEnabled: true,
      },
    }]);
    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([{
      id: "recipient-1", whatsappNumber: "+2348012345678",
      whatsappOptInAt: new Date("2026-08-01T10:00:00.000Z"), whatsappOptInSource: "USER_WRITTEN",
      user: { id: "owner-1", email: null, fullName: "Owner", role: "BUSINESS_OWNER", isActive: true },
    }]);

    await processMonthlyFinancialStatements(new Date("2026-09-01T08:00:00.000Z"));

    expect(whatsappMock.sendWhatsAppReceipt).not.toHaveBeenCalled();
    expect(staffReportMock.sendStaffReportWhatsApp).not.toHaveBeenCalled();
    expect(prismaMock.financialStatementDelivery.upsert).toHaveBeenCalledOnce();
    expect(prismaMock.financialStatementDelivery.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "FAILED" }),
    }));
    expect(loggerMock.error).toHaveBeenCalledWith(expect.objectContaining({ channel: "WHATSAPP" }), "Financial statement delivery failed");
  });

  it("classifies monthly business processing failures without logging exception text", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);
    const secret = "password=business-processing-secret";
    generationMock.generateBusinessFinancialStatement.mockRejectedValue(new Error(secret));

    await processMonthlyFinancialStatements(new Date("2026-09-01T08:00:00.000Z"));

    expect(JSON.stringify(loggerMock.error.mock.calls)).not.toContain(secret);
    expect(loggerMock.error).toHaveBeenCalledWith(
      { errorType: "Error", businessId: "business-1" },
      "Monthly financial statement processing failed",
    );
  });

  it("records the monthly processing audit event", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);

    await processMonthlyFinancialStatements(
      new Date("2026-09-01T08:00:00.000Z"),
    );

    expect(auditMock.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "financial_statement.monthly.processed",
        entityType: "FinancialStatement",
        entityId: "statement-1",
        businessId: "business-1",
        actorUserId: null,
        correlationId: null,
      }),
    );
  });

  it("starts only one scheduler timer", () => {
    vi.useFakeTimers();

    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    startFinancialStatementScheduler();
    startFinancialStatementScheduler();

    expect(setIntervalSpy).toHaveBeenCalledTimes(1);

    stopFinancialStatementScheduler();

    setIntervalSpy.mockRestore();
  });

  it("does not schedule daily financial statements", async () => {
    prismaMock.business.findMany.mockResolvedValue([business]);

    await expect(
      processDailyFinancialStatements(new Date("2026-09-02T08:00:00.000Z")),
    ).resolves.toEqual({ businessesScanned: 0 });

    expect(prismaMock.business.findMany).not.toHaveBeenCalled();
    expect(generationMock.generateBusinessFinancialStatement).not.toHaveBeenCalled();
    expect(emailMock.sendEmail).not.toHaveBeenCalled();
  });

  it("delivers the previous calendar year using the independent annual schedule", async () => {
    prismaMock.business.findMany.mockResolvedValue([{
      ...business,
      financialStatementConfig: {
        id: "config-1", businessId: "business-1",
        enabled: true, dayOfMonth: 1, hour: 8, minute: 0,
        emailEnabled: true, whatsappEnabled: false,
        dailyEnabled: false, dailyHour: 8, dailyMinute: 0,
        dailyEmailEnabled: true, dailyWhatsappEnabled: false,
        annualEnabled: true, annualMonth: 1, annualDayOfMonth: 1,
        annualHour: 8, annualMinute: 0, annualEmailEnabled: true,
        annualWhatsappEnabled: false,
      },
    }]);
    prismaMock.financialStatementRecipient.findMany.mockResolvedValue([{
      id: "recipient-1",
      whatsappNumber: null,
      user: {
        id: "owner-1", email: "owner@example.com", fullName: "Owner",
        role: "BUSINESS_OWNER", isActive: true,
      },
    }]);

    await processAnnualFinancialStatements(new Date("2027-01-01T08:00:00.000Z"));

    expect(generationMock.generateBusinessFinancialStatement).toHaveBeenCalledWith({
      businessId: "business-1",
      from: new Date("2025-12-31T23:00:00.000Z"),
      to: new Date("2026-12-31T23:00:00.000Z"),
    });
    expect(emailMock.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      subject: "Laundry Angel — Annual Financial Statement — 2026",
    }));
    expect(auditMock.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: "financial_statement.annual.processed",
    }));
  });



});
