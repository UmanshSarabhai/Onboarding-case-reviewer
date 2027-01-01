import {
  STUB_MODEL_ID,
  type AgentError,
  type AgentRunSummary,
  type ExecutionFailure,
  type ExecutionSummary,
  type Finding,
  type PolicyReasonCode,
  type TokenUsage,
} from "@onboarding/contracts";
import { useEffect, useState } from "react";
import { fetchExecution, fetchFindings } from "../../lib/api";
import { EventTimeline } from "./EventTimeline";
import { ReviewPanel } from "./ReviewPanel";
import { useExecutionEvents } from "./useExecutionEvents";

const REASON_DESCRIPTIONS: Record<PolicyReasonCode, string> = {
  APPROVAL_REQUIRED_BY_MODE: "The selected autonomy mode requires a person to approve every case.",
  REQUIRED_AGENT_FAILED: "A required agent did not produce a valid result.",
  RECOMMENDATION_UNKNOWN_FINDING: "The recommendation cited a finding that was not accepted.",
  MANDATORY_DOCUMENT_MISSING: "A mandatory document is missing.",
  HIGH_SEVERITY_IDENTITY_INCONSISTENCY: "Identity details differ between the application and a document.",
  HIGH_RISK_INDICATOR: "A configured risk rule was triggered.",
  CONFLICTING_FINDINGS: "Two agents report different values for the same piece of evidence.",
  INSUFFICIENT_EVIDENCE: "Evidence is expired, empty, uncorroborated, or could not be decided.",
  RECOMMENDATION_NOT_APPROVE: "The recommendation did not propose approval.",
};

const FAILURE_DESCRIPTIONS: Record<ExecutionFailure["reason"], string> = {
  WORKFLOW_DEADLINE_EXCEEDED: "The review ran past its total time limit and was stopped.",
  WORKFLOW_ERROR: "The workflow hit an unexpected error.",
  INTERRUPTED_BY_RESTART:
    "The API restarted while this review was running, so it stopped. Interrupted reviews are not resumed: start a new review, which takes a fresh snapshot of the case.",
};

/** Each agent's attempt count and latest attempt, in order of first appearance. */
function agentOutcomes(runs: AgentRunSummary[]) {
  const byAgent = new Map<string, AgentRunSummary[]>();
  for (const run of runs) byAgent.set(run.agentId, [...(byAgent.get(run.agentId) ?? []), run]);
  return [...byAgent].map(([agentId, attempts]) => ({
    agentId,
    attempts: attempts.length,
    last: attempts.reduce((a, b) => (b.attempt > a.attempt ? b : a)),
  }));
}

function tokens(usage: TokenUsage | null) {
  return usage ? `${usage.totalTokens} (${usage.promptTokens} prompt + ${usage.completionTokens} completion)` : "—";
}

function ErrorText({ error }: { error: AgentError }) {
  return (
    <>
      <code>{error.code}</code> {error.message} ({error.retryable ? "retryable" : "not retryable"}
      {error.retryAfterMs === undefined ? "" : `, provider asked to wait ${error.retryAfterMs} ms`})
    </>
  );
}

export function ExecutionView({ executionId, onBack }: { executionId: string; onBack: () => void }) {
  const [execution, setExecution] = useState<ExecutionSummary | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const { events, connection } = useExecutionEvents(executionId);
  const lastSequence = events.at(-1)?.sequenceNumber ?? 0;

  // Every event commits with the records it describes, so reloading when a new event arrives shows them.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [summary, found] = await Promise.all([fetchExecution(executionId), fetchFindings(executionId)]);
        if (cancelled) return;
        setExecution(summary);
        setFindings(found);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [executionId, lastSequence, reloads]);

  return (
    <div>
      <button onClick={onBack}>← Back to case</button>
      {error && <p className="error">Could not load execution: {error}</p>}
      {!error && !execution && <p>Loading execution…</p>}
      {execution && (
        <>
          <h2>Review of {execution.caseReference}</h2>
          <dl>
            <div>
              <dt>Status</dt>
              <dd>{execution.status === "interrupted" ? <strong className="error">interrupted</strong> : execution.status}</dd>
            </div>
            <div>
              <dt>Autonomy mode</dt>
              <dd>{execution.autonomyMode}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd>{new Date(execution.startedAt).toLocaleString()}</dd>
            </div>
            <div>
              <dt>Completed</dt>
              <dd>{execution.completedAt ? new Date(execution.completedAt).toLocaleString() : "—"}</dd>
            </div>
            <div>
              <dt>Latency</dt>
              <dd>
                {execution.metrics.latencyMs === null
                  ? "—"
                  : `${execution.metrics.latencyMs} ms (until the review paused for a person or ended)`}
              </dd>
            </div>
            <div>
              <dt>Retries</dt>
              <dd>{execution.metrics.retryCount}</dd>
            </div>
            <div>
              <dt>Token usage</dt>
              <dd>
                {execution.metrics.tokenUsage
                  ? tokens(execution.metrics.tokenUsage)
                  : "None reported (deterministic agents and the stub model use no tokens)"}
              </dd>
            </div>
            {execution.failure && (
              <div>
                <dt>{execution.status === "interrupted" ? "Interrupted because" : "Failure reason"}</dt>
                <dd>
                  <code>{execution.failure.reason}</code>: {FAILURE_DESCRIPTIONS[execution.failure.reason]} ({execution.failure.message})
                </dd>
              </div>
            )}
          </dl>

          <EventTimeline events={events} connection={connection} />

          <section>
            <h3>Agents</h3>
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Attempts</th>
                  <th>Retries</th>
                  <th>Final status</th>
                  <th>Final failure reason</th>
                </tr>
              </thead>
              <tbody>
                {agentOutcomes(execution.agentRuns).map(({ agentId, attempts, last }) => (
                  <tr key={agentId}>
                    <td>{agentId}</td>
                    <td>{attempts}</td>
                    <td>{attempts - 1}</td>
                    <td>{last.status}</td>
                    <td>{last.status === "completed" || !last.error ? "—" : <ErrorText error={last.error} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <h3>Agent attempts</h3>
            <p className="notice">Each attempt is kept as its own record; a retry never overwrites a failed attempt.</p>
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Attempt</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Tokens</th>
                  <th>Versions (agent / prompt / schema)</th>
                  <th>Error</th>
                </tr>
              </thead>
              <tbody>
                {execution.agentRuns.map((run) => (
                  <tr key={run.id}>
                    <td>{run.agentId}</td>
                    <td>{run.attempt}</td>
                    <td>{run.status}</td>
                    <td>{run.durationMs === null ? "—" : `${run.durationMs} ms`}</td>
                    <td>{tokens(run.tokenUsage)}</td>
                    <td>
                      {run.agentVersion} / {run.promptVersion} / {run.schemaVersion}
                    </td>
                    <td>{run.error ? <ErrorText error={run.error} /> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section>
            <h3>Recommendation</h3>
            {!execution.recommendation ? (
              <p>No recommendation has been made.</p>
            ) : (
              <>
                <p className="notice">
                  This is a proposal for a reviewer. Nothing has been approved or rejected.
                  {execution.recommendation.model === STUB_MODEL_ID
                    ? " No language model is configured, so a deterministic stub wrote this rationale from the findings."
                    : ` Rationale written by model ${execution.recommendation.model ?? "unknown"}.`}
                </p>
                <dl>
                  <div>
                    <dt>Recommended outcome</dt>
                    <dd>{execution.recommendation.outcome}</dd>
                  </div>
                  <div>
                    <dt>Rationale</dt>
                    <dd>{execution.recommendation.rationale}</dd>
                  </div>
                  <div>
                    <dt>Unresolved issues</dt>
                    <dd>
                      {execution.recommendation.unresolvedIssues.length === 0 ? (
                        "None"
                      ) : (
                        <ul>
                          {execution.recommendation.unresolvedIssues.map((issue) => (
                            <li key={issue}>{issue}</li>
                          ))}
                        </ul>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Cited findings</dt>
                    <dd>
                      {execution.recommendation.citedFindingIds.length === 0
                        ? "None"
                        : execution.recommendation.citedFindingIds.map((id) => (
                            <a key={id} href={`#finding-${id}`} className="citation">
                              {findings.find((finding) => finding.id === id)?.code ?? id}
                            </a>
                          ))}
                    </dd>
                  </div>
                  <div>
                    <dt>Versions (prompt / schema)</dt>
                    <dd>
                      {execution.recommendation.promptVersion} / {execution.recommendation.schemaVersion}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </section>

          <section>
            <h3>Policy evaluation</h3>
            {!execution.policyEvaluation ? (
              <p>The policy has not been evaluated.</p>
            ) : (
              <>
                <dl>
                  <div>
                    <dt>Human review required</dt>
                    <dd>{execution.policyEvaluation.requiresHumanReview ? "Yes" : "No"}</dd>
                  </div>
                  <div>
                    <dt>Reason codes</dt>
                    <dd>
                      {execution.policyEvaluation.reasonCodes.length === 0 ? (
                        "None"
                      ) : (
                        <ul>
                          {execution.policyEvaluation.reasonCodes.map((code) => (
                            <li key={code}>
                              <code>{code}</code>: {REASON_DESCRIPTIONS[code]}
                            </li>
                          ))}
                        </ul>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Policy version</dt>
                    <dd>{execution.policyEvaluation.policyVersion}</dd>
                  </div>
                  <div>
                    <dt>Evaluated</dt>
                    <dd>{new Date(execution.policyEvaluation.evaluatedAt).toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Synthetic outcome</dt>
                    <dd>{execution.policyEvaluation.syntheticOutcome ?? "None"}</dd>
                  </div>
                </dl>
                {execution.policyEvaluation.syntheticOutcome && (
                  <p className="notice">
                    No policy exception was found, so the recommendation is recorded as eligible for automatic progression.
                    This is a synthetic record only: no account was opened and no banking system was called.
                  </p>
                )}
              </>
            )}
          </section>

          <ReviewPanel execution={execution} onRecorded={() => setReloads((n) => n + 1)} />

          <section>
            <h3>Findings</h3>
            {findings.length === 0 ? (
              <p>No findings.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Severity</th>
                    <th>Code</th>
                    <th>Description</th>
                    <th>Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {findings.map((finding) => (
                    <tr key={finding.id} id={`finding-${finding.id}`}>
                      <td>{finding.agentId}</td>
                      <td>{finding.severity}</td>
                      <td>{finding.code}</td>
                      <td>{finding.description}</td>
                      <td>
                        {finding.evidenceReferences
                          .map((ref) => `${ref.sourceId} → ${ref.field}${ref.observedValue === undefined ? "" : ` = "${ref.observedValue}"`}`)
                          .join("; ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
