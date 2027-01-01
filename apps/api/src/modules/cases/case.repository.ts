import { randomUUID } from "node:crypto";
import type { CreateCaseRequest, DocumentInput, UpdateCaseRequest } from "@onboarding/contracts";
import type pg from "pg";
import { withTransaction } from "../../persistence/db";

export async function listCases(pool: pg.Pool) {
  const { rows } = await pool.query(
    `SELECT c.id, c.reference, c.demo_scenario, c.customer_profile->>'fullName' AS customer_name, c.created_at,
            count(d.id)::int AS document_count
       FROM cases c
       LEFT JOIN documents d ON d.case_id = c.id
      GROUP BY c.id
      ORDER BY c.reference`,
  );
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    demoScenario: row.demo_scenario,
    customerName: row.customer_name,
    documentCount: row.document_count,
    createdAt: row.created_at.toISOString(),
  }));
}

export async function findCase(pool: pg.Pool, caseId: string) {
  const { rows } = await pool.query("SELECT * FROM cases WHERE id = $1", [caseId]);
  const row = rows[0];
  if (!row) return null;
  const documents = await pool.query("SELECT * FROM documents WHERE case_id = $1 ORDER BY created_at, id", [caseId]);
  return {
    id: row.id,
    reference: row.reference,
    demoScenario: row.demo_scenario,
    demoFault: row.demo_fault,
    customerProfile: row.customer_profile,
    identity: row.identity,
    address: row.address,
    employment: row.employment,
    riskIndicators: row.risk_indicators,
    documents: documents.rows.map((doc) => ({
      id: doc.id,
      caseId: doc.case_id,
      documentType: doc.document_type,
      fileReference: doc.file_reference,
      extractionStatus: doc.extraction_status,
      metadata: doc.metadata,
    })),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

async function insertDocument(client: pg.PoolClient, caseId: string, d: DocumentInput) {
  await client.query(
    `INSERT INTO documents (case_id, document_type, file_reference, extraction_status, metadata)
     VALUES ($1, $2, $3, $4, $5)`,
    [caseId, d.documentType, d.fileReference, d.extractionStatus, d.metadata],
  );
}

/** Creates a manually entered synthetic case and its documents in one transaction, and returns its ID. */
export async function createCase(pool: pg.Pool, input: CreateCaseRequest): Promise<string> {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO cases (reference, customer_profile, identity, address, employment, risk_indicators)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        `SYN-M-${randomUUID().slice(0, 8).toUpperCase()}`,
        input.customerProfile,
        input.identity,
        input.address,
        input.employment,
        input.riskIndicators,
      ],
    );
    const caseId = rows[0]!.id;
    for (const d of input.documents) await insertDocument(client, caseId, d);
    return caseId;
  });
}

/**
 * Replaces the sections present in `update` in one transaction; see `UpdateCaseRequestSchema` for the document rules.
 * Executions keep the snapshot taken when they started, so an edit never reaches an existing execution.
 */
export async function updateCase(
  pool: pg.Pool,
  caseId: string,
  update: UpdateCaseRequest,
): Promise<"updated" | "not_found" | "unknown_document"> {
  return withTransaction(pool, async (client) => {
    const found = await client.query("SELECT id FROM cases WHERE id = $1 FOR UPDATE", [caseId]);
    if (!found.rows[0]) return "not_found";

    const keptIds = (update.documents ?? []).flatMap((d) => (d.id ? [d.id] : []));
    if (update.documents) {
      const existing = await client.query<{ id: string }>("SELECT id FROM documents WHERE case_id = $1", [caseId]);
      const existingIds = new Set(existing.rows.map((row) => row.id));
      if (keptIds.some((id) => !existingIds.has(id))) return "unknown_document";
    }

    await client.query(
      `UPDATE cases
          SET customer_profile = COALESCE($2, customer_profile),
              identity = COALESCE($3, identity),
              address = COALESCE($4, address),
              employment = COALESCE($5, employment),
              risk_indicators = COALESCE($6, risk_indicators),
              updated_at = now()
        WHERE id = $1`,
      [
        caseId,
        update.customerProfile ?? null,
        update.identity ?? null,
        update.address ?? null,
        update.employment ?? null,
        update.riskIndicators ?? null,
      ],
    );

    if (update.documents) {
      await client.query("DELETE FROM documents WHERE case_id = $1 AND NOT (id = ANY($2::uuid[]))", [caseId, keptIds]);
      for (const d of update.documents) {
        if (!d.id) {
          await insertDocument(client, caseId, d);
          continue;
        }
        await client.query(
          `UPDATE documents SET document_type = $3, file_reference = $4, extraction_status = $5, metadata = $6
            WHERE id = $1 AND case_id = $2`,
          [d.id, caseId, d.documentType, d.fileReference, d.extractionStatus, d.metadata],
        );
      }
    }
    return "updated";
  });
}
