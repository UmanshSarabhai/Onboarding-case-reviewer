import pg from "pg";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

export function createPool(connectionString: string, options: { searchPath?: string } = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    // Neon's free compute sleeps when idle; waking it can take 10s or more.
    connectionTimeoutMillis: 30_000,
    idleTimeoutMillis: 30_000,
    max: 5,
    options: options.searchPath ? `-c search_path=${options.searchPath}` : undefined,
  });
  // Neon closes idle connections; without this handler the process would crash.
  pool.on("error", (error) => {
    console.error("Idle database connection error:", error.message);
  });
  return pool;
}

export async function withTransaction<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
