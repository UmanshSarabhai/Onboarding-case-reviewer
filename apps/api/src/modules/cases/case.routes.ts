import { CaseDetailSchema, CaseListResponseSchema, CreateCaseRequestSchema, UpdateCaseRequestSchema } from "@onboarding/contracts";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { createCase, findCase, listCases, updateCase } from "./case.repository";

const CaseParamsSchema = z.object({ caseId: z.uuid() });

export function registerCaseRoutes(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/cases", async () => CaseListResponseSchema.parse(await listCases(pool)));

  app.post("/api/cases", async (request, reply) => {
    const body = CreateCaseRequestSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: z.prettifyError(body.error) });
    const caseId = await createCase(pool, body.data);
    return reply.code(201).send(CaseDetailSchema.parse(await findCase(pool, caseId)));
  });

  app.get("/api/cases/:caseId", async (request, reply) => {
    const params = CaseParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "caseId must be a UUID" });
    const found = await findCase(pool, params.data.caseId);
    if (!found) return reply.code(404).send({ error: "Case not found" });
    return CaseDetailSchema.parse(found);
  });

  app.patch("/api/cases/:caseId", async (request, reply) => {
    const params = CaseParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "caseId must be a UUID" });
    const body = UpdateCaseRequestSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: z.prettifyError(body.error) });
    const result = await updateCase(pool, params.data.caseId, body.data);
    if (result === "not_found") return reply.code(404).send({ error: "Case not found" });
    if (result === "unknown_document") {
      return reply.code(400).send({ error: "Every document id must belong to this case; leave id out to add a document" });
    }
    return CaseDetailSchema.parse(await findCase(pool, params.data.caseId));
  });
}
