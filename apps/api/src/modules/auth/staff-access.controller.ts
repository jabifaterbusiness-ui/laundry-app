import type { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { AppError } from "../../middleware/error-handler.js";
import { localDateTimeToUtc } from "./staff-access.service.js";

const idSchema = z.string().uuid();
const scheduleSchema = z.object({
  scope: z.enum(["BUSINESS", "BRANCH", "USER"]),
  branchId: idSchema.optional(),
  userId: idSchema.optional(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1).max(7)
    .refine((days) => new Set(days).size === days.length, "Days must be unique"),
  startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  isEnabled: z.boolean(),
}).superRefine((input, ctx) => {
  if (input.startTime === input.endTime) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endTime"], message: "Start and end times must differ" });
  }
  if (input.scope === "BUSINESS" && (input.branchId || input.userId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Business schedules cannot target a branch or user" });
  }
  if (input.scope === "BRANCH" && (!input.branchId || input.userId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Branch schedules require a branch and cannot target a user" });
  }
  if (input.scope === "USER" && !input.userId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "User schedules require a user" });
  }
});

const overrideSchema = z.object({
  branchId: idSchema.optional(),
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  isAllowed: z.boolean().default(false),
  reason: z.string().trim().min(1).max(1000),
}).refine((input) => input.endsAt > input.startsAt, {
  path: ["endsAt"], message: "End time must be after start time",
});

function context(req: Request) {
  if (!req.user?.businessId || !req.user.id) throw new AppError("Business context required", 403);
  return { businessId: req.user.businessId, actorUserId: req.user.id };
}

export async function listStaffAccessPolicies(req: Request, res: Response) {
  const { businessId } = context(req);
  const [business, schedules, overrides] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId }, select: { timezone: true } }),
    prisma.staffAccessSchedule.findMany({
      where: { businessId },
      include: {
        branch: { select: { id: true, name: true } },
        user: { select: { id: true, fullName: true, email: true } },
      },
      orderBy: [{ createdAt: "asc" }],
    }),
    prisma.staffAccessBlock.findMany({
      where: { businessId, revokedAt: null, endsAt: { gt: new Date() } },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
        branch: { select: { id: true, name: true } },
      },
      orderBy: { startsAt: "asc" },
    }),
  ]);
  res.status(200).json({ timezone: business?.timezone ?? "Africa/Lagos", schedules, overrides });
}

export async function upsertStaffAccessPolicy(req: Request, res: Response) {
  const { businessId, actorUserId } = context(req);
  const input = scheduleSchema.parse(req.body);
  const branchId = input.scope === "BRANCH" ? input.branchId! : input.scope === "USER" ? input.branchId ?? null : null;
  const userId = input.scope === "USER" ? input.userId! : null;

  if (branchId) {
    const branch = await prisma.branch.findFirst({ where: { id: branchId, businessId }, select: { id: true } });
    if (!branch) throw new AppError("Branch not found in this business", 404);
  }
  if (userId) {
    const user = await prisma.user.findFirst({ where: { id: userId, businessId, deletedAt: null }, select: { id: true, securityRole: true } });
    if (!user) throw new AppError("User not found in this business", 404);
    if (user.securityRole === "BUSINESS_OWNER") throw new AppError("Business owner accounts cannot be restricted by staff schedules", 400);
  }
  if (userId && branchId) {
    const membership = await prisma.userBranch.findUnique({
      where: { userId_branchId: { userId, branchId } },
      select: { id: true },
    });
    if (!membership) throw new AppError("The user is not assigned to this business branch", 400);
  }

  const where = { businessId, branchId, userId };
  const existing = await prisma.staffAccessSchedule.findFirst({ where });
  const data = {
    daysOfWeek: [...input.daysOfWeek].sort((a, b) => a - b),
    startTime: input.startTime,
    endTime: input.endTime,
    isEnabled: input.isEnabled,
  };
  const schedule = existing
    ? await prisma.staffAccessSchedule.update({ where: { id: existing.id }, data })
    : await prisma.staffAccessSchedule.create({ data: { ...where, ...data } });

  await recordAuditEvent({
    action: "staff_access.schedule_updated",
    entityType: "StaffAccessSchedule",
    entityId: schedule.id,
    businessId,
    actorUserId,
    metadata: { scope: input.scope, branchId, userId, daysOfWeek: data.daysOfWeek, startTime: data.startTime, endTime: data.endTime, isEnabled: data.isEnabled },
  });
  res.status(200).json(schedule);
}

export async function createStaffAccessOverride(req: Request, res: Response) {
  const { businessId, actorUserId } = context(req);
  const { userId } = z.object({ userId: idSchema }).parse(req.params);
  const input = overrideSchema.parse(req.body);
  const user = await prisma.user.findFirst({ where: { id: userId, businessId, deletedAt: null }, select: { id: true, securityRole: true } });
  if (!user) throw new AppError("User not found in this business", 404);
  if (user.securityRole === "BUSINESS_OWNER") throw new AppError("Business owner accounts cannot be restricted by staff schedules", 400);

  if (input.branchId) {
    const membership = await prisma.userBranch.findUnique({
      where: { userId_branchId: { userId, branchId: input.branchId } },
      include: { branch: { select: { businessId: true } } },
    });
    if (!membership || membership.branch.businessId !== businessId) {
      throw new AppError("The user is not assigned to this business branch", 400);
    }
  }

  const business = await prisma.business.findUnique({ where: { id: businessId }, select: { timezone: true } });
  if (!business) throw new AppError("Business not found", 404);
  const startsAt = localDateTimeToUtc(input.startsAt, business.timezone);
  const endsAt = localDateTimeToUtc(input.endsAt, business.timezone);
  if (endsAt <= startsAt) throw new AppError("End time must be after start time", 422);

  const override = await prisma.staffAccessBlock.create({
    data: {
      businessId,
      userId,
      branchId: input.branchId ?? null,
      startsAt,
      endsAt,
      isAllowed: input.isAllowed,
      reason: input.reason,
      createdById: actorUserId,
    },
  });
  await recordAuditEvent({
    action: input.isAllowed ? "staff_access.temporary_access_granted" : "staff_access.temporarily_blocked",
    entityType: "StaffAccessBlock",
    entityId: override.id,
    businessId,
    actorUserId,
    metadata: { userId, branchId: input.branchId ?? null, startsAt: input.startsAt, endsAt: input.endsAt, reason: input.reason },
  });
  res.status(201).json(override);
}

export async function revokeStaffAccessOverride(req: Request, res: Response) {
  const { businessId, actorUserId } = context(req);
  const { overrideId } = z.object({ overrideId: idSchema }).parse(req.params);
  const existing = await prisma.staffAccessBlock.findFirst({
    where: { id: overrideId, businessId, revokedAt: null },
    select: { id: true, userId: true },
  });
  if (!existing) throw new AppError("Active access override not found", 404);
  const revokedAt = new Date();
  await prisma.staffAccessBlock.update({ where: { id: existing.id }, data: { revokedAt } });
  await recordAuditEvent({
    action: "staff_access.override_revoked",
    entityType: "StaffAccessBlock",
    entityId: existing.id,
    businessId,
    actorUserId,
    metadata: { userId: existing.userId },
  });
  res.status(200).json({ id: existing.id, revokedAt });
}
