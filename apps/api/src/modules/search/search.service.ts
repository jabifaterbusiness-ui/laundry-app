import type { Role } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { hasPermission } from "../permissions/permissions.service.js";
import { normalizePhone } from "../customers/customers.validation.js";
import { getBranchResourceScope } from "../branches/branch-resource-scope.service.js";
import type { GlobalSearchQuery } from "./search.validation.js";

export type GlobalSearchResultType =
  | "CUSTOMER"
  | "ORDER"
  | "INVOICE"
  | "PAYMENT"
  | "REFUND"
  | "BRANCH"
  | "SERVICE"
  | "INVENTORY"
  | "INVENTORY_MOVEMENT";

export interface GlobalSearchResult {
  type: GlobalSearchResultType;
  id: string;
  title: string;
  subtitle: string;
  href: string;
}

type RankedResult = GlobalSearchResult & { rank: number };

const normalize = (value: string) => value.toLocaleLowerCase().replace(/[\p{P}\p{S}\s]/gu, "");

function orderStatusLabel(status: string) {
  return status === "RECEIVED" ? "Drop-off / Received Order" : status.replaceAll("_", " ");
}

function referenceVariants(query: string): string[] {
  const terms = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (terms.length === 0) return [];
  if (terms.length > 4) {
    // Keep long references bounded: try the entered form and uniform common
    // separators rather than generating a combinatorial separator product.
    const separators = ["", "-", " ", "_", "/"];
    return [...new Set([query, ...separators.map((separator) => terms.join(separator))])];
  }
  // References use a small set of conventional separators. Generate only
  // contiguous ordered forms, rather than AND-ing tokens that may occur in
  // unrelated positions in a reference.
  const separators = ["", "-", " ", "_", "/"];
  let variants = [terms[0]!];
  for (const term of terms.slice(1)) {
    variants = variants.flatMap((prefix) => separators.map((separator) => `${prefix}${separator}${term}`));
  }
  return variants;
}

function referenceWhere(fields: string[], query: string) {
  const terms = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (terms.length === 0) return [];
  if (terms.length > 4) {
    return fields.flatMap((field) => referenceVariants(query).map((variant) => ({
      [field]: { contains: variant, mode: "insensitive" as const },
    })));
  }

  return fields.flatMap((field) => referenceVariants(query).map((variant) => ({
    [field]: { contains: variant, mode: "insensitive" as const },
  })));
}

function exactReferenceWhere(fields: string[], query: string) {
  return fields.flatMap((field) => referenceVariants(query).map((variant) => ({
    [field]: { equals: variant, mode: "insensitive" as const },
  })));
}

function mergeById<T extends { id: string }>(priority: T[], candidates: T[]): T[] {
  const seen = new Set<string>();
  return [...priority, ...candidates].filter((candidate) => {
    if (seen.has(candidate.id)) return false;
    seen.add(candidate.id);
    return true;
  });
}

function rankResult(query: string, result: GlobalSearchResult, references: string | string[]): RankedResult {
  const q = normalize(query);
  const refs = (Array.isArray(references) ? references : [references]).map(normalize);
  const title = normalize(result.title);
  const identity = normalize(`${result.title} ${result.subtitle}`);

  let rank = 5;
  if (refs.some((ref) => ref === q) || title === q) rank = 0;
  else if (refs.some((ref) => ref.startsWith(q))) rank = 1;
  else if (refs.some((ref) => ref.includes(q))) rank = 2;
  else if (identity.includes(q)) rank = 4;

  return { ...result, rank };
}

export async function globalSearch(
  userId: string,
  role: Role,
  businessId: string,
  branchId: string,
  input: GlobalSearchQuery,
): Promise<GlobalSearchResult[]> {
  const query = input.q.trim();
  if (!query || !normalize(query)) return [];

  const normalizedPhone = normalizePhone(query);
  const digits = normalizedPhone.replace(/\D/gu, "");
  const phoneClauses = digits.length >= 3
    ? [
        { phone: { contains: digits } },
        ...(normalizedPhone.startsWith("+") ? [{ phone: { contains: normalizedPhone } }] : []),
      ]
    : [];
  const checks = [
    ["customers.view", "customers"],
    ["orders.view", "orders"],
    ["invoices.view", "invoices"],
    ["payments.view", "payments"],
    ["branches.view", "branches"],
    ["services.view", "services"],
    ["inventory.view", "inventory"],
  ] as const;
  const allowed = await Promise.all(checks.map(([code]) =>
    hasPermission(userId, businessId, role, code),
  ));
  const permissions = Object.fromEntries(checks.map(([, module], index) => [module, allowed[index]])) as Record<string, boolean>;

  const customerScope = await getBranchResourceScope({
    businessId,
    branchId,
    userId,
    resourceType: "CUSTOMERS",
  });

  const take = input.limit;
  const [customers, orders, invoices, payments, branches, services, items, movements,
    exactOrders, exactInvoices, exactPayments, exactMovements] = await Promise.all([
    permissions.customers
      ? prisma.customer.findMany({
          where: {
            businessId,
            AND: [
              {
                OR: [
                  { ownerBranchId: { in: customerScope.ownerBranchIds } },
                  { id: { in: customerScope.resourceIds } },
                ],
              },
            ],
            OR: [
              { id: { contains: query, mode: "insensitive" } },
              { name: { contains: query, mode: "insensitive" } },
              { email: { contains: query, mode: "insensitive" } },
              ...phoneClauses,
            ],
          },
          orderBy: { name: "asc" },
          take,
          select: { id: true, name: true, phone: true, email: true },
        })
      : Promise.resolve([]),
    permissions.orders
      ? prisma.order.findMany({
          where: {
            businessId,
            branchId,
            AND: [
              {
                customer: {
                  is: {
                    businessId,
                    OR: [
                      { ownerBranchId: { in: customerScope.ownerBranchIds } },
                      { id: { in: customerScope.resourceIds } },
                    ],
                  },
                },
              },
            ],
            OR: [
              { id: { contains: query, mode: "insensitive" } },
              ...referenceWhere(["orderNumber"], query),
              { customer: { name: { contains: query, mode: "insensitive" } } },
              { customer: { email: { contains: query, mode: "insensitive" } } },
              ...phoneClauses.map((clause) => ({ customer: clause })),
            ],
          },
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, customerId: true, orderNumber: true, status: true, customer: { select: { name: true, email: true, phone: true } } },
        })
      : Promise.resolve([]),
    permissions.invoices
      ? prisma.invoice.findMany({
          where: {
            businessId,
            branchId,
            order: {
              is: {
                businessId,
                branchId,
                customer: {
                  is: {
                    businessId,
                    OR: [
                      { ownerBranchId: { in: customerScope.ownerBranchIds } },
                      { id: { in: customerScope.resourceIds } },
                    ],
                  },
                },
              },
            },
            OR: [
              { id: { contains: query, mode: "insensitive" } },
              ...referenceWhere(["invoiceNumber"], query),
              { customerName: { contains: query, mode: "insensitive" } },
              { order: { orderNumber: { contains: query, mode: "insensitive" } } },
              { order: { customer: { email: { contains: query, mode: "insensitive" } } } },
              ...phoneClauses.map((clause) => ({ order: { customer: clause } })),
            ],
          },
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, invoiceNumber: true, status: true, customerName: true, order: { select: { orderNumber: true, customer: { select: { name: true, email: true, phone: true } } } } },
        })
      : Promise.resolve([]),
    permissions.payments
      ? prisma.payment.findMany({
          where: {
            businessId,
            branchId,
            invoice: {
              is: {
                businessId,
                branchId,
                order: {
                  is: {
                    businessId,
                    branchId,
                    customer: {
                      is: {
                        businessId,
                        OR: [
                          { ownerBranchId: { in: customerScope.ownerBranchIds } },
                          { id: { in: customerScope.resourceIds } },
                        ],
                      },
                    },
                  },
                },
              },
            },
            OR: [
              { id: { contains: query, mode: "insensitive" } },
              { reference: { contains: query, mode: "insensitive" } },
              { note: { contains: query, mode: "insensitive" } },
              { invoice: { is: { invoiceNumber: { contains: query, mode: "insensitive" } } } },
              { invoice: { is: { customerName: { contains: query, mode: "insensitive" } } } },
              { invoice: { is: { order: { is: { orderNumber: { contains: query, mode: "insensitive" } } } } } },
              {
                invoice: {
                  is: {
                    order: {
                      is: {
                        customer: {
                          is: { name: { contains: query, mode: "insensitive" } },
                        },
                      },
                    },
                  },
                },
              },
              ...phoneClauses.map((clause) => ({
                invoice: {
                  is: {
                    order: {
                      is: {
                        customer: {
                          is: clause,
                        },
                      },
                    },
                  },
                },
              })),
              {
                invoice: {
                  is: {
                    order: {
                      is: {
                        customer: {
                          is: { email: { contains: query, mode: "insensitive" } },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
          orderBy: { createdAt: "desc" },
          take,
          select: {
            id: true,
            amount: true,
            method: true,
            status: true,
            type: true,
            reference: true,
            note: true,
            invoice: { select: { invoiceNumber: true, customerName: true, order: { select: { orderNumber: true, customer: { select: { name: true, email: true, phone: true } } } } } },
          },
        })
      : Promise.resolve([]),
    permissions.branches
      ? prisma.branch.findMany({
          where: {
            businessId,
            userBranches: { some: { userId } },
            OR: [
              { id: { contains: query, mode: "insensitive" } },
              { name: { contains: query, mode: "insensitive" } },
            ],
          },
          orderBy: { name: "asc" },
          take,
          select: { id: true, name: true, isActive: true },
        })
      : Promise.resolve([]),
    permissions.services
      ? prisma.service.findMany({
          where: { businessId, OR: [{ id: { contains: query, mode: "insensitive" } }, { name: { contains: query, mode: "insensitive" } }] },
          orderBy: { name: "asc" },
          take,
          select: { id: true, name: true, isActive: true },
        })
      : Promise.resolve([]),
    permissions.inventory
      ? prisma.inventoryItem.findMany({
          where: {
            businessId,
            stocks: { some: { businessId, branchId } },
            OR: [{ id: { contains: query, mode: "insensitive" } }, { name: { contains: query, mode: "insensitive" } }],
          },
          orderBy: { name: "asc" },
          take,
          select: { id: true, name: true, unit: true },
        })
      : Promise.resolve([]),
    permissions.inventory
      ? prisma.inventoryMovement.findMany({
          where: {
            businessId,
            branchId,
            OR: [
              { id: { contains: query, mode: "insensitive" } },
              { reference: { contains: query, mode: "insensitive" } },
              ...referenceWhere(["reference"], query),
              { inventoryItem: { name: { contains: query, mode: "insensitive" } } },
            ],
          },
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, reference: true, type: true, inventoryItem: { select: { name: true } } },
        })
      : Promise.resolve([]),
    permissions.orders && referenceVariants(query).length > 0
      ? prisma.order.findMany({
          where: {
            businessId,
            branchId,
            AND: [
              {
                customer: {
                  is: {
                    businessId,
                    OR: [
                      { ownerBranchId: { in: customerScope.ownerBranchIds } },
                      { id: { in: customerScope.resourceIds } },
                    ],
                  },
                },
              },
            ],
            OR: exactReferenceWhere(["orderNumber"], query),
          },
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, customerId: true, orderNumber: true, status: true, customer: { select: { name: true, email: true, phone: true } } },
        })
      : Promise.resolve([]),
    permissions.invoices && referenceVariants(query).length > 0
      ? prisma.invoice.findMany({
          where: {
            businessId,
            branchId,
            order: {
              is: {
                businessId,
                branchId,
                customer: {
                  is: {
                    businessId,
                    OR: [
                      { ownerBranchId: { in: customerScope.ownerBranchIds } },
                      { id: { in: customerScope.resourceIds } },
                    ],
                  },
                },
              },
            },
            OR: exactReferenceWhere(["invoiceNumber"], query),
          },
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, invoiceNumber: true, status: true, customerName: true, order: { select: { orderNumber: true, customer: { select: { name: true, email: true, phone: true } } } } },
        })
      : Promise.resolve([]),
    permissions.payments && referenceVariants(query).length > 0
      ? prisma.payment.findMany({
          where: {
            businessId,
            branchId,
            invoice: {
              is: {
                businessId,
                branchId,
                order: {
                  is: {
                    businessId,
                    branchId,
                    customer: {
                      is: {
                        businessId,
                        OR: [
                          { ownerBranchId: { in: customerScope.ownerBranchIds } },
                          { id: { in: customerScope.resourceIds } },
                        ],
                      },
                    },
                  },
                },
              },
            },
            OR: exactReferenceWhere(["reference"], query),
          },
          orderBy: { createdAt: "desc" },
          take,
          select: {
            id: true,
            amount: true,
            method: true,
            status: true,
            type: true,
            reference: true,
            note: true,
            invoice: { select: { invoiceNumber: true, customerName: true, order: { select: { orderNumber: true, customer: { select: { name: true, email: true, phone: true } } } } } },
          },
        })
      : Promise.resolve([]),
    permissions.inventory && referenceVariants(query).length > 0
      ? prisma.inventoryMovement.findMany({
          where: { businessId, branchId, OR: exactReferenceWhere(["reference"], query) },
          orderBy: { createdAt: "desc" },
          take,
          select: { id: true, reference: true, type: true, inventoryItem: { select: { name: true } } },
        })
      : Promise.resolve([]),
  ]);

  const rankedOrders = mergeById(exactOrders, orders);
  const rankedInvoices = mergeById(exactInvoices, invoices);
  const rankedPayments = mergeById(exactPayments, payments);
  const rankedMovements = mergeById(exactMovements, movements);

  const results: RankedResult[] = [
    ...customers.map((row) => rankResult(query, { type: "CUSTOMER", id: row.id, title: row.name, subtitle: [row.phone, row.email].filter(Boolean).join(" · "), href: `/orders?customerId=${encodeURIComponent(row.id)}&openAccount=1` }, [row.id, row.phone, row.email ?? "", row.name])),
    ...rankedOrders.map((row) => {
      const matchingCustomer = customers.find((customer) => customer.id === row.customerId);
      return rankResult(
        query,
        { type: "ORDER", id: row.id, title: `Order #${row.orderNumber}`, subtitle: `${row.customer.name} · ${orderStatusLabel(row.status)}`, href: `/orders?orderId=${encodeURIComponent(row.id)}` },
        [row.orderNumber, row.customer.name ?? "", row.customer.email ?? "", row.customer.phone ?? "", matchingCustomer?.name ?? "", matchingCustomer?.email ?? "", matchingCustomer?.phone ?? ""],
      );
    }),
    ...rankedInvoices.map((row) => rankResult(query, { type: "INVOICE", id: row.id, title: `Invoice #${row.invoiceNumber}`, subtitle: `${row.customerName} · ${row.status}`, href: `/invoices?invoiceId=${encodeURIComponent(row.id)}` }, [row.invoiceNumber, row.customerName ?? "", row.order?.orderNumber ?? "", row.order?.customer?.name ?? "", row.order?.customer?.email ?? "", row.order?.customer?.phone ?? ""])),
    ...rankedPayments.map((row) => {
      const customerName = row.invoice?.customerName ?? "";
      const invoiceNumber = row.invoice?.invoiceNumber ?? "";
      const orderNumber = row.invoice?.order?.orderNumber ?? "";
      const customer = row.invoice?.order?.customer;
      return rankResult(query, {
        type: row.type === "REFUND" ? "REFUND" : "PAYMENT",
        id: row.id,
        title: row.reference
          ? `${row.type === "REFUND" ? "Refund" : "Payment"} · ${row.reference}`
          : `${row.type === "REFUND" ? "Refund" : "Payment"} · ${row.method} · ₦${row.amount.toLocaleString("en-NG")}`,
        subtitle: row.invoice
          ? `${customerName} · Invoice #${invoiceNumber} · ${row.status}`
          : row.status,
        href: `/payments?paymentId=${encodeURIComponent(row.id)}`,
      }, [row.reference || "", row.id, row.note ?? "", invoiceNumber, customerName, orderNumber, customer?.name ?? "", customer?.email ?? "", customer?.phone ?? ""]);
    }),
    ...branches.map((row) => rankResult(query, { type: "BRANCH", id: row.id, title: row.name, subtitle: row.isActive ? "Active branch" : "Inactive branch", href: "/branches" }, [row.id, row.name])),
    ...services.map((row) => rankResult(query, { type: "SERVICE", id: row.id, title: row.name, subtitle: row.isActive ? "Active service" : "Inactive service", href: "/services" }, [row.id, row.name])),
    ...items.map((row) => rankResult(query, { type: "INVENTORY", id: row.id, title: row.name, subtitle: row.unit, href: "/inventory" }, [row.id, row.name])),
    ...rankedMovements.map((row) => rankResult(query, { type: "INVENTORY_MOVEMENT", id: row.id, title: `Inventory ${row.type.toLocaleLowerCase().replaceAll("_", " ")}`, subtitle: `${row.inventoryItem.name}${row.reference ? ` · ${row.reference}` : ""}`, href: "/inventory" }, [row.reference || "", row.id])),
  ];

  return results
    // The database reference candidate query is intentionally broad to retain
    // punctuation/spacing variants. Drop candidates that do not match the
    // normalized reference or descriptive identity as an ordered substring.
    .filter((result) => result.rank < 5)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, take)
    .map(({ rank: _rank, ...result }) => result);
}
