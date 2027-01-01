import { createPool, requireEnv } from "../src/persistence/db";
import { runMigrations } from "../src/persistence/migrate";

const pool = createPool(requireEnv("DATABASE_URL_UNPOOLED"));
try {
  const applied = await runMigrations(pool);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "No pending migrations.");
} finally {
  await pool.end();
}
