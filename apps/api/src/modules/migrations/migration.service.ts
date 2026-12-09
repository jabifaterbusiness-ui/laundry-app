import { createHash } from "node:crypto";
import path from "node:path";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middleware/error-handler.js";
import { readZip } from "./archive.js";
import { parseDbf, readDbfHeader, type DbfTable } from "./formats/dbf.js";
import { parseCsv, parseJson, type TabularTable } from "./formats/tabular.js";
import { readMigrationSource, storeMigrationSource } from "./storage.js";
import type { MigrationSourceType, Prisma } from "@prisma/client";
import { normalizePhone } from "../customers/customers.validation.js";
import * as XLSX from "xlsx";
import { config } from "../../config/index.js";

interface DetectedTable {
  fileName: string;
  format: string;
  rows: Record<string, unknown>[];
  headers: string[];
  tableName?: string;
  sizeBytes: number;
  sha256: string;
  unsupportedReason?: string;
}

export interface CustomerFieldMapping {
  name?: string | undefined;
  firstName?: string | undefined;
  lastName?: string | undefined;
  phone?: string | undefined;
  email?: string | undefined;
  address?: string | undefined;
  notes?: string | undefined;
}

interface CustomerCandidate {
  sourceRow: number;
  sourceFile: string;
  legacyId?: string | undefined;
  name: string;
  phone: string;
  email?: string | undefined;
  address?: string | undefined;
  notes?: string | undefined;
}

export interface MigrationSummary {
  files: number;
  tables: number;
  records: number;
  supported: { customers: number };
  unsupported: Array<{ file: string; table: string; rows: number; reason: string }>;
  warnings: string[];
  errors: string[];
  customerPreview: CustomerCandidate[];
  customerHeaders: string[];
  customerMapping: CustomerFieldMapping;
}

const CUSTOMER_FILE_NAMES = new Set(["CUSTOMER.DBF", "CUSTOMERS.CSV", "CUSTOMER.CSV", "CUSTOMERS.JSON", "CUSTOMER.JSON"]);

function sourceTypeForName(name: string): MigrationSourceType {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".zip") return "DBF";
  if (ext === ".dbf") return "DBF";
  if (ext === ".csv") return "CSV";
  if (ext === ".json") return "JSON";
  if (ext === ".xlsx" || ext === ".xls") return "XLSX";
  return "UNKNOWN";
}

function clean(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

function firstValue(row: Record<string, unknown>, names: string[]): string {
  for (const name of names) {
    const direct = row[name];
    if (direct !== undefined && direct !== null && clean(direct)) return clean(direct);
    const key = Object.keys(row).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
    if (key && clean(row[key])) return clean(row[key]);
  }
  return "";
}

function guessMapping(headers: string[]): CustomerFieldMapping {
  const lower = headers.map((header) => ({ header, lower: header.toLowerCase() }));
  const find = (names: string[]) => lower.find((item) => names.includes(item.lower))?.header;
  return {
    name: find(["name", "customername", "customer_name", "fullname", "full_name", "company"]),
    firstName: find(["fname", "firstname", "first_name", "first", "givenname"]),
    lastName: find(["lname", "lastname", "last_name", "last", "surname"]),
    phone: find(["phone", "phonenumber", "phone_number", "mobile", "mobilephone", "cphone", "hphone", "wphone"]),
    email: find(["email", "emailaddress", "email_address"]),
    address: find(["address", "address1", "street"]),
    notes: find(["note", "notes", "customernote"]),
  };
}

function customerCandidate(row: Record<string, unknown>, sourceFile: string, sourceRow: number, mapping?: CustomerFieldMapping): CustomerCandidate | null {
  const firstName = mapping?.firstName ? clean(row[mapping.firstName]) : firstValue(row, ["FNAME", "FIRSTNAME", "FIRST_NAME", "FIRST", "GIVENNAME"]);
  const lastName = mapping?.lastName ? clean(row[mapping.lastName]) : firstValue(row, ["LNAME", "LASTNAME", "LAST_NAME", "LAST", "SURNAME"]);
  const company = mapping?.name ? clean(row[mapping.name]) : firstValue(row, ["COMPANY", "COMPANYNAME", "BUSINESS", "CUSTOMERNAME", "NAME"]);
  const name = [firstName, lastName].filter(Boolean).join(" ") || company;
  const phone = mapping?.phone ? clean(row[mapping.phone]) : firstValue(row, ["PHONE", "PHONENUMBER", "PHONE_NUMBER", "MOBILE", "MOBILEPHONE", "CPHONE", "HPHONE", "WPHONE"]);
  if (!name || !phone) return null;
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) return null;
  const addressParts = [mapping?.address ? clean(row[mapping.address]) : firstValue(row, ["ADDRESS", "ADDRESS1", "STREET"]), firstValue(row, ["ADDRESS2", "ADDRESS_2"]), firstValue(row, ["CITY"]), firstValue(row, ["PROV", "STATE", "REGION"]), firstValue(row, ["PCODE", "POSTCODE", "ZIP", "ZIPCODE"])].filter(Boolean);
  const legacyId = firstValue(row, ["IDCUSTOMER", "CUSTOMERID", "CUSTOMER_ID", "ID", "CUSTCODE"]);
  const email = mapping?.email ? clean(row[mapping.email]) : firstValue(row, ["EMAIL", "EMAILADDRESS", "EMAIL_ADDRESS"]);
  const notes = mapping?.notes ? clean(row[mapping.notes]) : firstValue(row, ["NOTE", "NOTES", "CUSTOMERNOTE"]);
  return { sourceRow, sourceFile, legacyId: legacyId || undefined, name, phone: normalizedPhone, email: email || undefined, address: addressParts.join(", ") || undefined, notes: notes || undefined };
}

function parseXlsx(name: string, buffer: Buffer): DetectedTable[] {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });

  return workbook.SheetNames.flatMap((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) return [];

    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: null,
    });

    const headers = rows.length > 0 ? Object.keys(rows[0]!) : [];

    return [{
      fileName: `${name}#${sheetName}`,
      format: "xlsx",
      rows,
      headers,
      tableName: sheetName,
      sizeBytes: buffer.length,
      sha256: createHash("sha256").update(buffer).digest("hex"),
    }];
  });
}

function parseFile(name: string, buffer: Buffer, memoBuffer?: Buffer): DetectedTable[] {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".dbf") {
    const table: DbfTable = parseDbf(name, buffer, config.migrations.maxRowsPerTable, memoBuffer);
    return [{ fileName: name, format: "dbf", rows: table.rows, headers: table.fields.map((field) => field.name), tableName: path.basename(name, ext).toUpperCase(), sizeBytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") }];
  }
  if (ext === ".csv") {
    const table: TabularTable = parseCsv(name, buffer, config.migrations.maxRowsPerTable);
    return [{ fileName: name, format: "csv", rows: table.rows, headers: table.headers, tableName: path.basename(name, ext).toUpperCase(), sizeBytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") }];
  }
  if (ext === ".json") {
    const table = parseJson(name, buffer);
    return [{ fileName: name, format: "json", rows: table.rows, headers: table.headers, tableName: path.basename(name, ext).toUpperCase(), sizeBytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex") }];
  }
  if (ext === ".xlsx" || ext === ".xls") return parseXlsx(name, buffer);
  return [];
}

function parseSource(sourceName: string, buffer: Buffer): DetectedTable[] {
  if (path.extname(sourceName).toLowerCase() !== ".zip") {
    try {
      return parseFile(sourceName, buffer);
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes("does not contain customer records") ||
          error.message.includes("no usable record objects"))
      ) {
        throw new AppError(error.message, 422);
      }
      throw error;
    }
  }

  const entries = readZip(buffer);
  const tables: DetectedTable[] = [];
  const byPath = new Map(entries.map((entry) => [entry.path.toLowerCase(), entry.data]));

  for (const entry of entries) {
    const ext = path.extname(entry.path).toLowerCase();

    if (ext === ".dbf") {
      const header = readDbfHeader(entry.path, entry.data);
      const headers = header.fields.map((field) => field.name);

      const customerLike =
        CUSTOMER_FILE_NAMES.has(sourceFileBaseName(entry.path)) ||
        (
          headers.some((field) =>
            ["FNAME", "FIRSTNAME", "FIRST_NAME", "GIVENNAME"].includes(field)
          ) &&
          headers.some((field) =>
            ["LNAME", "LASTNAME", "LAST_NAME", "SURNAME"].includes(field)
          ) &&
          headers.some((field) =>
            ["WPHONE", "HPHONE", "CPHONE", "PHONE", "MOBILE", "MOBILEPHONE"].includes(field)
          )
        );

      if (!customerLike) continue;

      const memoPath = `${entry.path.slice(0, -4)}.fpt`.toLowerCase();
      tables.push(
        ...parseFile(
          entry.path,
          entry.data,
          byPath.get(memoPath),
        ),
      );
      continue;
    }

    if (![".csv", ".json", ".xlsx", ".xls"].includes(ext)) continue;

    if (ext === ".json") {
      try {
        tables.push(...parseFile(entry.path, entry.data));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unsupported JSON structure";
        if (
          !message.includes("does not contain customer records") &&
          !message.includes("no usable record objects")
        ) {
          throw error;
        }
        const value: unknown = JSON.parse(entry.data.toString("utf8"));
        const headers =
          value !== null && typeof value === "object" && !Array.isArray(value)
            ? Object.keys(value)
            : [];
        tables.push({
          fileName: entry.path,
          format: "json",
          rows: [],
          headers,
          tableName: path.basename(entry.path, ext).toUpperCase(),
          sizeBytes: entry.data.length,
          sha256: createHash("sha256").update(entry.data).digest("hex"),
          unsupportedReason: message,
        });
      }
      continue;
    }

    tables.push(...parseFile(entry.path, entry.data));
  }

  return tables;
}

function sourceFileBaseName(fileName: string): string {
  return path.basename(fileName).toUpperCase();
}

function isCustomerTable(table: DetectedTable): boolean {
  const base = sourceFileBaseName(table.fileName);
  if (CUSTOMER_FILE_NAMES.has(base)) return true;
  const headers = new Set(table.headers.map((h) => h.toLowerCase()));
  const hasName = ["name", "customername", "fname", "firstname"].some((h) => headers.has(h));
  const hasPhone = ["phone", "phonenumber", "mobile", "cphone", "hphone", "wphone"].some((h) => headers.has(h));
  return hasName && hasPhone;
}

function analyzeTables(tables: DetectedTable[], customerMapping?: CustomerFieldMapping): { summary: MigrationSummary; candidates: CustomerCandidate[] } {
  const summary: MigrationSummary = { files: new Set(tables.map((table) => table.fileName.split("#", 1)[0])).size, tables: tables.length, records: 0, supported: { customers: 0 }, unsupported: [], warnings: [], errors: [], customerPreview: [], customerHeaders: [], customerMapping: customerMapping ?? {} };
  const candidates: CustomerCandidate[] = [];
  for (const table of tables) {
    summary.records += table.rows.length;
    if (!isCustomerTable(table)) {
      summary.unsupported.push({ file: table.fileName, table: table.tableName ?? "unknown", rows: table.rows.length, reason: table.unsupportedReason ?? "No importer is currently registered for this entity/table. The records are preserved in the source backup and will not be silently discarded." });
      continue;
    }
    let invalid = 0;
    if (summary.customerHeaders.length === 0) summary.customerHeaders = table.headers;
    if (table.rows.length === 0) {
      summary.warnings.push(`${table.fileName}: no customer records were found in this file.`);
    }
    table.rows.forEach((row, index) => {
      const candidate = customerCandidate(row, table.fileName, index + 1, customerMapping);
      if (!candidate) invalid += 1;
      else candidates.push(candidate);
    });
    if (invalid > 0) summary.warnings.push(`${table.fileName}: ${invalid} customer rows have no usable name or phone and will be skipped.`);
  }
  summary.supported.customers = candidates.length;
  summary.customerPreview = candidates.slice(0, 20);
  return { summary, candidates };
}

export async function analyzeMigrationSource(input: { businessId: string; userId: string; sourceName: string; buffer: Buffer }) {
  if (input.buffer.length === 0) throw new AppError("Uploaded backup is empty", 422);
  const sourceType = sourceTypeForName(input.sourceName);
  const job = await prisma.migrationJob.create({ data: { businessId: input.businessId, createdById: input.userId, sourceType, sourceName: input.sourceName, status: "ANALYZING", sourcePath: "pending", sourceSha256: createHash("sha256").update(input.buffer).digest("hex") } });
  try {
    const stored = await storeMigrationSource(job.id, input.buffer);
    const tables = parseSource(input.sourceName, input.buffer);
    const customerTable = tables.find(isCustomerTable);
    const customerMapping = customerTable ? guessMapping(customerTable.headers) : {};
    const { summary, candidates } = analyzeTables(tables, customerMapping);
    await prisma.migrationFile.createMany({
      data: tables.map((table) => ({ jobId: job.id, relativePath: table.fileName, format: table.format, tableName: table.tableName ?? null, sizeBytes: table.sizeBytes, sha256: table.sha256, rowCount: table.rows.length, headers: table.headers })),
    });
    if (summary.unsupported.length > 0) {
      await prisma.migrationIssue.createMany({ data: summary.unsupported.map((item) => ({ jobId: job.id, severity: "WARNING", code: "UNSUPPORTED_TABLE", message: item.reason, sourceFile: item.file, details: { table: item.table, rows: item.rows } })) });
    }
    const invalidCount = summary.warnings.length;
    if (invalidCount) await prisma.migrationIssue.create({ data: { jobId: job.id, severity: "WARNING", code: "INVALID_CUSTOMER_ROWS", message: summary.warnings.join(" ") } });
    const updated = await prisma.migrationJob.update({
  where: { id: job.id },
  data: {
    status: "READY",
    sourcePath: stored.path,
    summary: JSON.parse(JSON.stringify({ ...summary, customerPreview: candidates })),
  },
});
    return { job: updated, summary };
  } catch (error) {
    await prisma.migrationJob.update({ where: { id: job.id }, data: { status: "FAILED", errorMessage: error instanceof Error ? error.message : "Migration analysis failed" } });
    throw error;
  }
}

export async function getMigrationJob(businessId: string, jobId: string) {
  const job = await prisma.migrationJob.findFirst({ where: { id: jobId, businessId }, include: { files: true, issues: true } });
  if (!job) throw new AppError("Migration job not found", 404);
  return job;
}

async function loadCandidates(job: { sourceName: string; sourcePath: string }, mapping?: CustomerFieldMapping): Promise<CustomerCandidate[]> {
  const buffer = await readMigrationSource(job.sourcePath);
  const tables = parseSource(job.sourceName, buffer);
  const { candidates } = analyzeTables(tables, mapping);
  return candidates;
}

export async function importMigrationJob(input: {
  businessId: string;
  userId: string;
  jobId: string;
  duplicatePolicy: "skip" | "merge" | "create";
  mapping?: CustomerFieldMapping;
}) {
  const job = await prisma.migrationJob.findFirst({
    where: {
      id: input.jobId,
      businessId: input.businessId,
    },
  });

  if (!job) {
    throw new AppError("Migration job not found", 404);
  }

  if (job.status !== "READY") {
    throw new AppError(
      "Migration job is not ready to be imported",
      409,
    );
  }

  // Parse and validate the source before claiming the job or opening a
  // transaction. Credential/configuration JSON and empty exports must never
  // be reported as successful zero-customer imports.
  const candidates = await loadCandidates(job, input.mapping);
  if (candidates.length === 0) {
    throw new AppError(
      "No valid customer records were found. Select a customer-data export and verify its field mapping before importing.",
      422,
    );
  }

  // Claim READY atomically: two concurrent requests may both read READY,
  // but only one may transition the job to IMPORTING.
  const claim = await prisma.migrationJob.updateMany({
    where: { id: job.id, businessId: input.businessId, status: "READY" },
    data: { status: "IMPORTING" },
  });
  if (claim.count !== 1) {
    throw new AppError(
      "This migration job is already being imported or is no longer ready.",
      409,
    );
  }

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        let created = 0;
        let skipped = 0;
        let merged = 0;
        let invalid = 0;

        const chunkSize = 500;

        // Prevent repeated source rows from creating multiple customers
        // under skip/merge policies. "create" intentionally permits them.
        const acceptedSourcePhones = new Set<string>();

        for (let offset = 0; offset < candidates.length; offset += chunkSize) {
          const chunk = candidates.slice(offset, offset + chunkSize);

          const phones = [
            ...new Set(
              chunk
                .map((candidate) => candidate.phone)
                .filter((phone): phone is string => Boolean(phone)),
            ),
          ];

          const existing = phones.length
            ? await tx.customer.findMany({
                where: {
                  businessId: input.businessId,
                  phone: { in: phones },
                },
              })
            : [];

          const existingByPhone = new Map(
            existing.map((customer) => [customer.phone, customer]),
          );

          const toCreate: Prisma.CustomerCreateManyInput[] = [];

          for (const candidate of chunk) {
            if (!candidate.name || !candidate.phone) {
              invalid += 1;
              continue;
            }

            const current = existingByPhone.get(candidate.phone);

            if (current) {
              if (input.duplicatePolicy === "skip") {
                skipped += 1;
                continue;
              }

              if (input.duplicatePolicy === "create") {
                toCreate.push({
                  businessId: input.businessId,
                  name: candidate.name,
                  phone: candidate.phone,
                  email: candidate.email ?? null,
                  address: candidate.address ?? null,
                  notes: candidate.notes ?? null,
                });
                continue;
              }

              const data: Prisma.CustomerUpdateInput = {};

              if (!current.email && candidate.email) {
                data.email = candidate.email;
              }

              if (!current.address && candidate.address) {
                data.address = candidate.address;
              }

              if (!current.notes && candidate.notes) {
                data.notes = candidate.notes;
              }

              if (Object.keys(data).length) {
                await tx.customer.update({
                  where: { id: current.id },
                  data,
                });
              }

              merged += 1;
              continue;
            }

            if (
              input.duplicatePolicy !== "create" &&
              acceptedSourcePhones.has(candidate.phone)
            ) {
              skipped += 1;
              continue;
            }

            toCreate.push({
              businessId: input.businessId,
              name: candidate.name,
              phone: candidate.phone,
              email: candidate.email ?? null,
              address: candidate.address ?? null,
              notes: candidate.notes ?? null,
            });

            if (input.duplicatePolicy !== "create") {
              acceptedSourcePhones.add(candidate.phone);
            }
          }

          if (toCreate.length) {
            const createResult = await tx.customer.createMany({
              data: toCreate,
            });

            created += createResult.count;
          }
        }

        const summary = {
          imported: {
            customersCreated: created,
            customersMerged: merged,
            customersSkipped: skipped,
            invalidRows: invalid,
          },
          duplicatePolicy: input.duplicatePolicy,
        };

        const existingSummary =
          job.summary && typeof job.summary === "object"
            ? (job.summary as Record<string, unknown>)
            : {};

        await tx.migrationJob.update({
          where: { id: job.id },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
            errorMessage: null,
            summary: {
              ...existingSummary,
              import: summary,
            },
          },
        });

        return summary;
      },
      {
        maxWait: 10_000,
        timeout: 120_000,
      },
    );

    return result;
  } catch (error) {
    // The transaction has already rolled back. Keep the job auditable as
    // FAILED using a separate database operation outside that transaction.
    await prisma.migrationJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        errorMessage:
          error instanceof Error ? error.message : "Migration import failed",
      },
    });

    throw error;
  }
}
