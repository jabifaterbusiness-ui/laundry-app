import { describe, expect, it } from "vitest";
import { envSchema } from "../../src/config/env.js";

const productionBase = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://laundryangel:secret@localhost:5432/laundryangel",
  JWT_ACCESS_SECRET: "a".repeat(40),
  JWT_REFRESH_SECRET: "b".repeat(40),
};

describe("production environment security validation", () => {
  it("rejects the built-in development migration-storage key in production", () => {
    const result = envSchema.safeParse(productionBase);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({
          path: ["MIGRATION_STORAGE_KEY"],
          message: expect.stringContaining("explicitly configured"),
        }),
      ]));
    }
  });


  it("rejects an unfilled migration-storage placeholder in production", () => {
    const result = envSchema.safeParse({
      ...productionBase,
      MIGRATION_STORAGE_KEY: "REPLACE_WITH_LONG_RANDOM_MIGRATION_STORAGE_KEY",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: ["MIGRATION_STORAGE_KEY"] }),
      ]));
    }
  });

  it("rejects the lowercase placeholder shipped in the API env example", () => {
    const result = envSchema.safeParse({
      ...productionBase,
      MIGRATION_STORAGE_KEY: "replace-with-a-random-secret-at-least-16-characters",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: ["MIGRATION_STORAGE_KEY"] }),
      ]));
    }
  });

  it("rejects mixed-case replacement placeholders with surrounding whitespace", () => {
    const result = envSchema.safeParse({
      ...productionBase,
      MIGRATION_STORAGE_KEY: "  RePlAcE-With-Long-Random-Migration-Storage-Key  ",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: ["MIGRATION_STORAGE_KEY"] }),
      ]));
    }
  });

  it("accepts a separately configured migration-storage secret in production", () => {
    const result = envSchema.safeParse({
      ...productionBase,
      MIGRATION_STORAGE_KEY: "unique-production-migration-key-" + "x".repeat(32),
    });

    expect(result.success).toBe(true);
  });

  it("keeps the development fallback available outside production", () => {
    const result = envSchema.safeParse({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://laundryangel:secret@localhost:5432/laundryangel",
      JWT_ACCESS_SECRET: "a".repeat(40),
      JWT_REFRESH_SECRET: "b".repeat(40),
    });

    expect(result.success).toBe(true);
  });
});
