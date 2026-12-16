import type { Request, Response } from "express";
import { AppError } from "../../middleware/error-handler.js";
import { recordAuditEvent } from "../../lib/audit.js";
import {
  announcementRecipientSearchSchema, createAnnouncementSchema, customerGroupIdSchema, customerGroupSchema, reminderConfigSchema, reminderSendSchema,
  statusRuleIdSchema, statusRuleSchema, unpickedOrdersQuerySchema,
} from "./communications.validation.js";
import {
  createAnnouncement, deleteCustomerGroup, getUnpickedOrderReminderConfig, listCommunicationDeliveries, listCustomerGroups, listOrderStatusRules, searchAnnouncementRecipients,
  listUnpickedOrders, removeOrderStatusRule, saveOrderStatusRule,
  saveUnpickedOrderReminderConfig, saveCustomerGroup, updateCustomerGroup, sendUnpickedReminders, retryWhatsAppDelivery,
} from "./communications.service.js";
function requireBranchId(req: Request): string {
  if (!req.branchId) throw new AppError("This action requires an active branch", 403);
  return req.branchId;
}
function requireBusinessId(req: Request): string {
  if (!req.user?.businessId) throw new AppError("This action requires an account scoped to a business", 403);
  return req.user.businessId;
}
export async function getAnnouncementRecipients(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const branchId = requireBranchId(req);
  const { q } = announcementRecipientSearchSchema.parse(req.query);
  const data = await searchAnnouncementRecipients({
    businessId,
    branchId,
    userId: req.user!.id,
    query: q,
  });
  res.status(200).json({ data });
}

export async function sendAnnouncement(req: Request, res: Response) {
  const id = requireBusinessId(req);
  const input = createAnnouncementSchema.parse(req.body);
  const result = await createAnnouncement({
    businessId: id, branchId: requireBranchId(req), userId: req.user!.id, createdByUserId: req.user!.id,
    title: input.title, message: input.message, channels: input.channels, audience: input.audience,
    ...(input.whatsappTemplateName !== undefined ? { whatsappTemplateName: input.whatsappTemplateName } : {}),
    ...(input.whatsappTemplateLanguage !== undefined ? { whatsappTemplateLanguage: input.whatsappTemplateLanguage } : {}),
    ...(input.customerIds !== undefined ? { customerIds: input.customerIds } : {}),
    ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
  });
  await recordAuditEvent({ action: "communications.announcement_sent", entityType: "AnnouncementCampaign", entityId: result.campaignId, businessId: id, actorUserId: req.user!.id, correlationId: req.correlationId ?? null, metadata: { recipientCount: result.recipientCount, channels: input.channels, audience: input.audience } });
  res.status(201).json(result);
}
export async function getCustomerGroups(req: Request, res: Response) {
  res.status(200).json({ data: await listCustomerGroups(requireBusinessId(req), requireBranchId(req), req.user!.id) });
}
export async function createCustomerGroup(req: Request, res: Response) {
  const id = requireBusinessId(req);
  const input = customerGroupSchema.parse(req.body);
  const group = await saveCustomerGroup({ businessId: id, branchId: requireBranchId(req), userId: req.user!.id, name: input.name, customerIds: input.customerIds, ...(input.description !== undefined ? { description: input.description } : {}) });
  await recordAuditEvent({ action: "communications.customer_group_created", entityType: "CustomerGroup", entityId: group.id, businessId: id, actorUserId: req.user!.id, correlationId: req.correlationId ?? null, metadata: { name: group.name, memberCount: group._count.members } });
  res.status(201).json(group);
}
export async function updateCustomerGroupMembers(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const { id } = customerGroupIdSchema.parse(req.params);
  const input = customerGroupSchema.parse(req.body);
  const group = await updateCustomerGroup({ businessId, branchId: requireBranchId(req), userId: req.user!.id, groupId: id, name: input.name, customerIds: input.customerIds, ...(input.description !== undefined ? { description: input.description } : {}) });
  await recordAuditEvent({ action: "communications.customer_group_updated", entityType: "CustomerGroup", entityId: group.id, businessId, actorUserId: req.user!.id, correlationId: req.correlationId ?? null, metadata: { name: group.name, memberCount: group._count.members } });
  res.status(200).json(group);
}
export async function removeCustomerGroup(req: Request, res: Response) {
  const businessId = requireBusinessId(req);
  const { id } = customerGroupIdSchema.parse(req.params);
  await deleteCustomerGroup(id, businessId);
  await recordAuditEvent({ action: "communications.customer_group_deleted", entityType: "CustomerGroup", entityId: id, businessId, actorUserId: req.user!.id, correlationId: req.correlationId ?? null, metadata: {} });
  res.status(204).send();
}
export async function listStatusRules(req: Request, res: Response) {
  res.status(200).json({ data: await listOrderStatusRules(requireBusinessId(req)) });
}
export async function saveStatusRule(req: Request, res: Response) {
  const id = requireBusinessId(req);
  const input = statusRuleSchema.parse(req.body);
  const rule = await saveOrderStatusRule({
    businessId: id, status: input.status, enabled: input.enabled, channel: input.channel,
    ...(input.whatsappMessage !== undefined ? { whatsappMessage: input.whatsappMessage } : {}),
    ...(input.whatsappTemplateName !== undefined ? { whatsappTemplateName: input.whatsappTemplateName } : {}),
    ...(input.whatsappTemplateLanguage !== undefined ? { whatsappTemplateLanguage: input.whatsappTemplateLanguage } : {}),
    ...(input.emailSubject !== undefined ? { emailSubject: input.emailSubject } : {}),
    ...(input.emailMessage !== undefined ? { emailMessage: input.emailMessage } : {}),
  });
  await recordAuditEvent({ action: "communications.status_rule_saved", entityType: "OrderStatusNotificationRule", entityId: rule.id, businessId: id, actorUserId: req.user!.id, correlationId: req.correlationId ?? null, metadata: { status: rule.status, enabled: rule.enabled, channel: rule.channel } });
  res.status(200).json(rule);
}
export async function deleteStatusRule(req: Request, res: Response) {
  const id = requireBusinessId(req);
  const { id: ruleId } = statusRuleIdSchema.parse(req.params);
  await removeOrderStatusRule(ruleId, id);
  res.status(204).send();
}
export async function getReminderConfig(req: Request, res: Response) {
  res.status(200).json(await getUnpickedOrderReminderConfig(requireBusinessId(req)));
}
export async function saveReminderConfig(req: Request, res: Response) {
  const id = requireBusinessId(req);
  const input = reminderConfigSchema.parse(req.body);
  const config = await saveUnpickedOrderReminderConfig(id, input);
  await recordAuditEvent({ action: "communications.unpicked_reminder_config_saved", entityType: "UnpickedOrderReminderConfig", entityId: config.id, businessId: id, actorUserId: req.user!.id, correlationId: req.correlationId ?? null, metadata: input });
  res.status(200).json(config);
}
export async function getUnpickedOrders(req: Request, res: Response) {
  const filters = unpickedOrdersQuerySchema.parse(req.query);
  res.status(200).json({ data: await listUnpickedOrders(requireBusinessId(req), requireBranchId(req), filters) });
}
export async function sendReminders(req: Request, res: Response) {
  const id = requireBusinessId(req);
  const input = reminderSendSchema.parse(req.body);
  const result = await sendUnpickedReminders({ businessId: id, branchId: requireBranchId(req), ...input });
  await recordAuditEvent({ action: "communications.unpicked_reminders_sent", entityType: "Order", entityId: "bulk", businessId: id, actorUserId: req.user!.id, correlationId: req.correlationId ?? null, metadata: { orderCount: result.orderCount, channels: input.channels } });
  res.status(200).json(result);
}


export async function getDeliveries(req: Request, res: Response) {
  res.status(200).json({
    data: await listCommunicationDeliveries(requireBusinessId(req), requireBranchId(req), req.user!.id),
  });
}


export async function retryWhatsAppDeliveryController(req: Request, res: Response) {
  const { id } = statusRuleIdSchema.parse(req.params);
  const business = requireBusinessId(req);
  const branch = requireBranchId(req);
  const result = await retryWhatsAppDelivery(id, business, branch, req.user!.id);
  await recordAuditEvent({
    action: "communications.whatsapp_delivery_retried",
    entityType: "CommunicationDelivery",
    entityId: result.deliveryId ?? id,
    businessId: business,
    actorUserId: req.user!.id,
    correlationId: req.correlationId ?? null,
    metadata: {
      sourceDeliveryId: id,
      retryDeliveryId: result.deliveryId ?? null,
      retryAttempt: result.retryAttempt ?? null,
      status: result.status,
    },
  });
  res.status(200).json(result);
}
