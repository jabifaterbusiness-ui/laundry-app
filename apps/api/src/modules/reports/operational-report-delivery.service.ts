import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import { recordAuditEvent } from "../../lib/audit.js";
import type { OperationalReportConfigInput } from "./operational-report-delivery.validation.js";

function defaultConfig(businessId: string) {
  return {
    id: "",
    businessId,
    enabled: false,
    dailyEnabled: false,
    dailyHour: 8,
    dailyMinute: 0,
    dailyEmailEnabled: true,
    dailyWhatsappEnabled: false,
    monthlyEnabled: false,
    monthlyDayOfMonth: 1,
    monthlyHour: 8,
    monthlyMinute: 0,
    monthlyEmailEnabled: true,
    monthlyWhatsappEnabled: false,
    annualEnabled: false,
    annualMonth: 1,
    annualDayOfMonth: 1,
    annualHour: 8,
    annualMinute: 0,
    annualEmailEnabled: true,
    annualWhatsappEnabled: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

export async function getOperationalReportConfig(businessId: string) {
  return await prisma.operationalReportConfig.findUnique({ where: { businessId } })
    ?? defaultConfig(businessId);
}

export async function updateOperationalReportConfig(
  businessId: string,
  input: OperationalReportConfigInput,
  actorUserId: string,
  correlationId: string | null,
) {
  if (input.dailyWhatsappEnabled || input.monthlyWhatsappEnabled || input.annualWhatsappEnabled) {
    const connection = await prisma.whatsAppBusinessConnection.findUnique({
      where: { businessId },
      select: { status: true, staffReportTemplateName: true, staffReportTemplateLanguage: true },
    });
    if (connection?.status !== "CONNECTED" || !connection.staffReportTemplateName || !connection.staffReportTemplateLanguage) {
      throw new AppError("Connect WhatsApp and select an approved staff-report template under Communications before enabling WhatsApp operational-report delivery.", 422);
    }
  }

  const config = await prisma.operationalReportConfig.upsert({
    where: { businessId },
    create: { businessId, ...input },
    update: input,
  });

  await recordAuditEvent({
    action: "operational_report.schedule_updated",
    entityType: "OperationalReportConfig",
    entityId: config.id,
    businessId,
    actorUserId,
    correlationId,
    metadata: {
      enabled: config.enabled,
      dailyEnabled: config.dailyEnabled,
      monthlyEnabled: config.monthlyEnabled,
      annualEnabled: config.annualEnabled,
    },
  });

  return config;
}
