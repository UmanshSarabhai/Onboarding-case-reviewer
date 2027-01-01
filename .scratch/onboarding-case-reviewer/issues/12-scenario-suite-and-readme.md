# 12: Synthetic scenario suite and README

**What to build:** A repeatable set of synthetic demo cases that exercise normal, exception, and failure paths, each with an automated test asserting its outcome, plus a README that lets another engineer run and review the project.

Demo cases:

1. Clean case, all information consistent
2. Missing mandatory document
3. Identity mismatch (name or date of birth)
4. Address discrepancy that may be explainable
5. High-risk indicator triggered
6. Ambiguous evidence, where the agent returns uncertainty rather than inventing a conclusion
7. Agent failure (provider timeout)
8. Invalid output (malformed model response)
9. Conflicting results requiring escalation

**Blocked by:** 07, 08, 09, 10

**Status:** resolved

- [x] All nine cases are seeded and selectable in the UI
- [x] Each case has a test asserting its expected terminal status and reason codes, using mocked model responses
- [x] Latency, token usage, and retry count are recorded per execution and visible for the demo runs
- [x] The README covers setup, architecture, key trade-offs, in-process execution limits, and that the system uses synthetic data only and performs no real banking actions

## Comments

Notes from ticket 12 (implemented):

- **Seed** (`persistence/seed.ts`): ten cases. Reused SYN-0001 (1 clean), SYN-0002 (2 missing document), SYN-0004 (3 identity mismatch), and SYN-0005 (5 high risk). Added SYN-0006 (4: the utility bill shows a previous address, giving two `ADDRESS_MISMATCH`), SYN-0007 (6: passport date of birth `23/08/1995` and industry "Gambling software development", giving `IDENTITY_VALUE_AMBIGUOUS` and `RISK_RULE_INCONCLUSIVE`), SYN-0008 (7: clean data plus demo fault `provider_timeout`), SYN-0009 (8: clean data plus demo fault `malformed_output`), and SYN-0010 (9: the passport agrees with the application's date of birth and a second identity document, a driving licence, does not). SYN-0003 is labelled "Extra: several exceptions at once". Each seed case has `demoScenario` (the UI label; the leading number is the ticket's scenario number) and `demoFault`. The seed is still idempotent: `ON CONFLICT (id) DO UPDATE` refreshes only `demo_scenario` and `demo_fault`, so rows seeded earlier get their labels and keep all other data.
- **Migrations (additive):** `0007_case_demo_scenarios.sql` adds nullable `cases.demo_scenario` and `cases.demo_fault`. `0008_agent_run_token_usage.sql` adds nullable `agent_runs.token_usage jsonb`. Both are applied on the real DB.
- **Contracts:** `CaseSummary.demoScenario` (nullable); `CaseDetail.demoScenario` and `CaseDetail.demoFault` (`DemoFaultSchema`: `provider_timeout | malformed_output`) default to `null`, so execution snapshots taken before this ticket still parse. `CreateCaseRequestSchema` and `UpdateCaseRequestSchema` are strict objects without these fields, so the API cannot set them (tested). New `TokenUsageSchema`; the agent result envelope has an optional `tokenUsage`; `AgentRunSummary.tokenUsage`; `ExecutionSummary.metrics: { latencyMs, retryCount, tokenUsage }`.
- **Demo fault mechanism (cases 7 and 8):** the fault is on the case, so it is copied into the execution's snapshot. `buildRecommendationInput` adds `demoFault` to the input only when it is set, so it is recorded in `agent_runs.input_snapshot`. `buildRecommendationPrompt` strips it before building the prompt, so no model sees it; for any other input the prompt is byte-identical, so the prompt version stays `v2`. The agent passes it beside the prompt as `ChatRequest.demoFault`. The OpenAI-compatible provider builds its body from named fields only, so it never sends the fault (tested against the local HTTP server). Only `recommendationStubProvider` acts on it: `provider_timeout` waits until the attempt's signal aborts, and `malformed_output` returns `{"outcome":"approved","rationale":"Synthetic demo fault: …"}` (an invalid outcome and missing lists, so Zod rejects it). A test runs SYN-0008 with a mocked non-stub provider and shows it completes normally. The case page shows a yellow notice naming the fault and saying a real model never sees it.
- **Fast live timeout:** `STUB_FAILURE_CONFIG` in `failure-policy.ts` gives the Recommendation Agent a 5 s timeout (2 attempts). `server.ts` uses it only when `llmProviderFromEnv()` returns nothing. With a real model configured, the defaults apply unchanged (60 s). `createReviewWorkflow` and `buildApp` defaults are unchanged, so existing tests are unaffected. Live, the timeout case took 16 s.
- **Metrics:** latency is computed in `findExecution` as the time from `started_at` to the first `human_review_required` event, or else to `completed_at`. It excludes time waiting for a reviewer (verified live: unchanged after the decisions), and it is null while the run is still going. Retries are attempts with `attempt > 1`. Token usage is recorded for **every** attempt that returned a result with `tokenUsage`, including rejected ones, because those tokens were spent. It is read in `invokeAttempt` with `TokenUsageSchema.safeParse`, written by `completeAgentRun`, `completeRecommendationRun`, and `failAgentRun`, and summed per execution (null when no attempt reported usage). The OpenAI-compatible provider maps `usage.prompt_tokens`, `usage.completion_tokens`, and `usage.total_tokens`; a missing or malformed `usage` block is dropped (`.catch(undefined)`) rather than failing the reply. The execution view shows latency, retries, and token usage, plus a Tokens column per attempt. I did not add metric columns to the case's previous-reviews table; the script below covers the demo runs.
- **Script:** `npm run scenarios` (`apps/api/scripts/run-scenarios.ts`) starts one `human_review_on_exception` review of every case with a `demoScenario` against a running API, one at a time so latencies are not inflated by each other. It polls until each leaves `initialising`/`running`, then prints case, scenario, status, reason codes, latency, retries, tokens, and execution ID. `API_URL` overrides the default `http://127.0.0.1:3001`.
- **Tests** (165 total, 152 + 13, about 90 s wall). `test/scenarios.test.ts` has a check that the nine numbered labels each appear once, plus one test per scenario. Each runs the seeded case through the real workflow with the stub model and `{ recommendation: { timeoutMs: 1000, maxAttempts: 2 }, sleep: no-op }`, and asserts: the status, the exact reason codes, the finding codes, each Recommendation Agent attempt (`completed`, `timed_out:TIMEOUT` twice, or `failed:INVALID_OUTPUT` twice), that no recommendation exists without an accepted attempt, and the metrics (`retryCount`, and `tokenUsage: null` for the stub). Two more tests: a demo fault never reaches a non-stub provider, with its token usage recorded per attempt and per execution; and the API request schemas reject `demoFault`. `test/recommendation.test.ts` gained one provider test: usage is parsed, a malformed usage block is dropped, and the fault is not in the request body.
- **Case 9 interpretation (judgement call):** policy.v1's `CONFLICTING_FINDINGS` means two *different agents* cite the same snapshot field with different observed values. The three deterministic agents read disjoint fields (the document agent reports blank fields, identity compares non-blank ones, and risk reads different sections), so no seeded case can produce it live. I made case 9 "identity documents disagree" (codes `HIGH_SEVERITY_IDENTITY_INCONSISTENCY`, `RECOMMENDATION_NOT_APPROVE`). The cross-agent `CONFLICTING_FINDINGS` path stays covered by the mocked-agent test in `policy.test.ts`, and the README says so. To show that code live, an analysis agent would need to be model-backed, or a third stub-only fault would need to reach an analysis agent, which I avoided.
- **README** rewritten around ticket 10's recovery and idempotency sections, which are kept verbatim. It covers the synthetic-data, no-banking-action, and no-KYC/AML statement up front; setup (`neon link`, `neon env pull` or a manual `.env.local`, then install, migrate, seed, dev, test, and typecheck); an architecture Mermaid diagram and workspace layout; the six workflow stages with their timeouts and retries; trade-offs linked to ADRs 0001–0003; the demo scenario table with expected outcomes; how to run the scenarios and decide waiting reviews; the metrics definitions; how to plug in an OpenAI-compatible model (stated as tested only against a local mock server); and what is not built.
- **Live run (real DB, 2027-01-01, no `LLM_*`, stub model):** migrations `0007` and `0008` were applied, and the seed was run twice. All ten seeded cases match their seed definitions; there are 11 cases in total, including ticket 11's `SYN-M-0DB23976`, and no leftover `test_` schemas. The API was started and `npm run scenarios` was run (review on exception):

  | Case | Scenario | Status | Reason codes | Latency | Retries | Tokens |
  |---|---|---|---|---|---|---|
  | SYN-0001 | 1 clean | completed | — | 6149 ms | 0 | — |
  | SYN-0002 | 2 missing document | waiting_for_review | MANDATORY_DOCUMENT_MISSING, RECOMMENDATION_NOT_APPROVE | 4653 ms | 0 | — |
  | SYN-0004 | 3 identity mismatch | waiting_for_review | HIGH_SEVERITY_IDENTITY_INCONSISTENCY, RECOMMENDATION_NOT_APPROVE | 5160 ms | 0 | — |
  | SYN-0006 | 4 address discrepancy | waiting_for_review | RECOMMENDATION_NOT_APPROVE | 4783 ms | 0 | — |
  | SYN-0005 | 5 high risk | waiting_for_review | HIGH_RISK_INDICATOR, RECOMMENDATION_NOT_APPROVE | 4645 ms | 0 | — |
  | SYN-0007 | 6 ambiguous | waiting_for_review | INSUFFICIENT_EVIDENCE, RECOMMENDATION_NOT_APPROVE | 4595 ms | 0 | — |
  | SYN-0008 | 7 provider timeout | waiting_for_review | REQUIRED_AGENT_FAILED | 16010 ms | 1 | — |
  | SYN-0009 | 8 malformed output | waiting_for_review | REQUIRED_AGENT_FAILED | 5102 ms | 1 | — |
  | SYN-0010 | 9 conflicting documents | waiting_for_review | HIGH_SEVERITY_IDENTITY_INCONSISTENCY, RECOMMENDATION_NOT_APPROVE | 4642 ms | 0 | — |
  | SYN-0003 | extra | waiting_for_review | MANDATORY_DOCUMENT_MISSING, HIGH_SEVERITY_IDENTITY_INCONSISTENCY, HIGH_RISK_INDICATOR, INSUFFICIENT_EVIDENCE, RECOMMENDATION_NOT_APPROVE | 4550 ms | 0 | — |

  In SYN-0008, both recommendation attempts were `timed_out` at 5002 ms with `TIMEOUT`. In SYN-0009, both attempts (the second was the repair) were `failed` with `INVALID_OUTPUT` and a Zod message naming `output.outcome`. Neither has a recommendation. Latency is dominated by Neon round trips; the agents themselves take 1–3 ms. All nine waiting executions were then decided through `POST /review` as reviewer `scenario-demo` (reject for SYN-0003 and SYN-0005, approve for SYN-0006, request more information for the rest); each returned 201 and ended `completed_with_manual_review`. Nothing is left waiting from this run. The API was stopped.
- **Not done here:**
  - No real model has been tried, so token usage has only been seen from mocks.
  - The web changes (scenario column, case-page scenario and fault notices, metrics rows, Tokens column) were typechecked and built but not opened in a browser.
  - No metric columns on the previous-reviews table.
  - The model is not recorded on failed recommendation attempts (pre-existing: `failAgentRun` does not store it).
