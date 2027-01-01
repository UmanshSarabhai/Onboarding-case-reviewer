import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import type pg from "pg";

/** LangGraph checkpoint tables live next to ours: in the connection's current schema (`public`, or a test schema). */
export async function createCheckpointer(pool: pg.Pool): Promise<PostgresSaver> {
  const { rows } = await pool.query<{ schema: string }>("SELECT current_schema() AS schema");
  return new PostgresSaver(pool, undefined, { schema: rows[0]!.schema });
}
