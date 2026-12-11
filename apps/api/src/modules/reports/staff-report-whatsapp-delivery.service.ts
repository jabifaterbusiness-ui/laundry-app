import { getPlatformConfig } from "../platform/platform-config.service.js";
import { AppError } from "../../middleware/error-handler.js";
import { sendApprovedWhatsAppTemplate, uploadWhatsAppTemplateImage } from "../whatsapp/whatsapp-templates.service.js";

export async function sendStaffReportWhatsApp(input: {
  businessId: string;
  phone: string;
  templateName: string | null;
  language: string | null;
  variables: [string, string, string, string];
  image: Buffer;
  consentRecorded: boolean;
}) {
  if (!input.consentRecorded) {
    throw new AppError("The report recipient has no complete recorded WhatsApp consent.", 422);
  }
  if (!input.templateName || !input.language) {
    throw new AppError("Configure an approved staff-report WhatsApp template before sending reports.", 422);
  }
  const platform = await getPlatformConfig();
  if (!platform.whatsappMessagingEnabled) {
    throw new AppError("WhatsApp messaging is currently disabled by the platform.", 503);
  }
  const headerImageId = await uploadWhatsAppTemplateImage(input.businessId, input.image);
  return sendApprovedWhatsAppTemplate({
    businessId: input.businessId,
    phone: input.phone,
    templateName: input.templateName,
    language: input.language,
    variables: input.variables,
    headerImageId,
    requireInboundConversation: false,
    recipientConsentVerified: true,
  });
}
