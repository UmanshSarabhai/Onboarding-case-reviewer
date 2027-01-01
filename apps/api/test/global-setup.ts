import { randomBytes } from "node:crypto";
import type { TestProject } from "vitest/node";
import { createPool, requireEnv } from "../src/persistence/db";
import { runMigrations } from "../src/persistence/migrate";
import { seed } from "../src/persistence/seed";

declare module "vitest" {
  export interface ProvidedContext {
    testSchema: string;
  }
}

/** Creates the shared throwaway schema for the test run, and drops only that schema afterwards. */
export default async function setup(project: TestProject) {
  const { schema, drop } = await createTestSchema();
  project.provide("testSchema", schema);
  return drop;
}

/** Creates a migrated and seeded `test_<random>` schema. `drop` removes only that schema. */
export async function createTestSchema() {
  const schema = `test_${randomBytes(6).toString("hex")}`;
  const admin = createPool(requireEnv("DATABASE_URL_UNPOOLED"));
  await admin.query(`CREATE SCHEMA ${schema}`);

  const drop = async () => {
    try {
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
  };

  const pool = createTestPool(schema);
  try {
    await runMigrations(pool);
    await seed(pool);
  } catch (error) {
    await drop();
    throw error;
  } finally {
    await pool.end();
  }
  return { schema, drop };
}

// Setting search_path at connect time needs a direct connection; Neon's pooler does not support startup options.
export function createTestPool(schema: string) {
  return createPool(requireEnv("DATABASE_URL_UNPOOLED"), { searchPath: schema });
}
