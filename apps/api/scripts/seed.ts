import { createPool, requireEnv } from "../src/persistence/db";
import { seed, seedCases } from "../src/persistence/seed";

const pool = createPool(requireEnv("DATABASE_URL"));
try {
  await seed(pool);
  console.log(`Seeded ${seedCases.length} synthetic cases.`);
} finally {
  await pool.end();
}
