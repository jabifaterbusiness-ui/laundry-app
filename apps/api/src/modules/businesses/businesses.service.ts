import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";

export interface UpdateBusinessBrandingData {
  receiptPrimaryColor?: string | null | undefined;
  receiptAccentColor?: string | null | undefined;
  receiptBackgroundColor?: string | null | undefined;
  receiptTextColor?: string | null | undefined;
  receiptHeaderStyle?: string | null | undefined;
  defaultCustomerAgreement?: string | undefined;
}

const brandingSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  website: true,
  address: true,
  logoUrl: true,
  receiptPrimaryColor: true,
  receiptAccentColor: true,
  receiptBackgroundColor: true,
  receiptTextColor: true,
  receiptHeaderStyle: true,
  defaultCustomerAgreement: true,
} as const;

export async function getBusinessBranding(businessId: string) {
  const business = await prisma.business.findUnique({
    where: {
      id: businessId,
    },
    select: brandingSelect,
  });

  if (!business) {
    throw new AppError("Business not found", 404);
  }

  return business;
}

export async function setBusinessLogo(
  businessId: string,
  logoUrl: string,
) {
  const result = await prisma.business.updateMany({
    where: {
      id: businessId,
    },
    data: {
      logoUrl,
    },
  });

  if (result.count === 0) {
    throw new AppError("Business not found", 404);
  }

  return getBusinessBranding(businessId);
}

export async function clearBusinessLogo(
  businessId: string,
) {
  const result = await prisma.business.updateMany({
    where: {
      id: businessId,
    },
    data: {
      logoUrl: null,
    },
  });

  if (result.count === 0) {
    throw new AppError("Business not found", 404);
  }

  return getBusinessBranding(businessId);
}

export async function updateBusinessBranding(
  businessId: string,
  data: UpdateBusinessBrandingData,
) {
  const patch: Prisma.BusinessUpdateManyMutationInput = {};

  if (data.receiptPrimaryColor !== undefined) {
    patch.receiptPrimaryColor = data.receiptPrimaryColor;
  }

  if (data.receiptAccentColor !== undefined) {
    patch.receiptAccentColor = data.receiptAccentColor;
  }

  if (data.receiptBackgroundColor !== undefined) {
    patch.receiptBackgroundColor = data.receiptBackgroundColor;
  }

  if (data.receiptTextColor !== undefined) {
    patch.receiptTextColor = data.receiptTextColor;
  }

  if (data.receiptHeaderStyle !== undefined) {
    patch.receiptHeaderStyle = data.receiptHeaderStyle;
  }

  if (data.defaultCustomerAgreement !== undefined) {
    patch.defaultCustomerAgreement = data.defaultCustomerAgreement;
  }

  const result = await prisma.business.updateMany({
    where: {
      id: businessId,
    },
    data: patch,
  });

  if (result.count === 0) {
    throw new AppError("Business not found", 404);
  }

  return getBusinessBranding(businessId);
}

export async function getBusinessSecuritySettings(businessId: string) {
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: {
      sessionInactivityTimeoutMinutes: true,
      staffLoginRestrictionEnabled: true,
      staffLoginDefaultLogoutTime: true,
      staffLoginDefaultResumeTime: true,
      timezone: true,
    },
  });
  if (!business) throw new AppError("Business not found", 404);
  return business;
}

export async function updateBusinessSecuritySettings(
  businessId: string,
  data: {
    sessionInactivityTimeoutMinutes?: number | undefined;
    staffLoginRestrictionEnabled?: boolean | undefined;
    staffLoginDefaultLogoutTime?: string | undefined;
    staffLoginDefaultResumeTime?: string | undefined;
  },
) {
  const current = await getBusinessSecuritySettings(businessId);
  const nextEnabled = data.staffLoginRestrictionEnabled ?? current.staffLoginRestrictionEnabled;
  const nextLogout = data.staffLoginDefaultLogoutTime ?? current.staffLoginDefaultLogoutTime;
  const nextResume = data.staffLoginDefaultResumeTime ?? current.staffLoginDefaultResumeTime;

  if (nextEnabled && nextLogout === nextResume) {
    throw new AppError("Default resume time and logout time must be different when staff login restrictions are enabled", 422);
  }

  const securityTimeoutChanged =
    data.sessionInactivityTimeoutMinutes !== undefined &&
    current.sessionInactivityTimeoutMinutes !== data.sessionInactivityTimeoutMinutes;

  const businessUpdate = prisma.business.updateMany({
    where: { id: businessId },
    data: {
      ...(data.sessionInactivityTimeoutMinutes !== undefined
        ? { sessionInactivityTimeoutMinutes: data.sessionInactivityTimeoutMinutes }
        : {}),
      ...(data.staffLoginRestrictionEnabled !== undefined
        ? { staffLoginRestrictionEnabled: data.staffLoginRestrictionEnabled }
        : {}),
      ...(data.staffLoginDefaultLogoutTime !== undefined
        ? { staffLoginDefaultLogoutTime: data.staffLoginDefaultLogoutTime }
        : {}),
      ...(data.staffLoginDefaultResumeTime !== undefined
        ? { staffLoginDefaultResumeTime: data.staffLoginDefaultResumeTime }
        : {}),
    },
  });

  if (securityTimeoutChanged) {
    await prisma.$transaction([
      businessUpdate,
      prisma.sensitiveAuthorization.updateMany({
        where: { businessId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  } else {
    await businessUpdate;
  }

  return getBusinessSecuritySettings(businessId);
}
