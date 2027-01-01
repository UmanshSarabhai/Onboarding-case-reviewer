import { CaseListResponseSchema, ExecutionSummarySchema, StartExecutionResponseSchema } from "@onboarding/contracts";

// Starts one review of every seeded demo case against a running API, one at a time, and prints each outcome.
const baseUrl = process.env.API_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3001}`;
const autonomyMode = "human_review_on_exception";

async function api(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`${baseUrl}${path}`, init);
  if (!response.ok) throw new Error(`${init?.method ?? "GET"} ${path} failed with HTTP ${response.status}`);
  return response.json();
}

const cases = CaseListResponseSchema.parse(await api("/api/cases")).filter((c) => c.demoScenario);
const rows = [];
for (const c of cases) {
  const { executionId } = StartExecutionResponseSchema.parse(
    await api(`/api/cases/${c.id}/executions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ autonomyMode }),
    }),
  );
  let summary = ExecutionSummarySchema.parse(await api(`/api/executions/${executionId}`));
  while (summary.status === "initialising" || summary.status === "running") {
    await new Promise((resolve) => setTimeout(resolve, 500));
    summary = ExecutionSummarySchema.parse(await api(`/api/executions/${executionId}`));
  }
  rows.push({
    case: c.reference,
    scenario: c.demoScenario,
    status: summary.status,
    reasonCodes: summary.policyEvaluation?.reasonCodes.join(", ") || "—",
    latencyMs: summary.metrics.latencyMs,
    retries: summary.metrics.retryCount,
    tokens: summary.metrics.tokenUsage?.totalTokens ?? "—",
    executionId,
  });
}
console.log(`Mode: ${autonomyMode}`);
console.table(rows);
