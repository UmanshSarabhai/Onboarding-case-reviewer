import type { CaseDetail, CaseExecution, DemoFault } from "@onboarding/contracts";
import { useEffect, useState } from "react";
import { fetchCase, fetchCaseExecutions } from "../../lib/api";
import { StartReview } from "../executions/StartReview";
import { CaseForm } from "./CaseForm";

const DEMO_FAULT_DESCRIPTIONS: Record<DemoFault, string> = {
  provider_timeout: "never answers, so every Recommendation Agent attempt times out",
  malformed_output: "replies with an incomplete, invalid object, so every Recommendation Agent attempt is rejected",
};

function Fields({ title, values }: { title: string; values: Record<string, unknown> }) {
  return (
    <section>
      <h3>{title}</h3>
      <dl>
        {Object.entries(values).map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{String(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function PastExecutions({ caseId, onOpen }: { caseId: string; onOpen: (executionId: string) => void }) {
  const [executions, setExecutions] = useState<CaseExecution[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCaseExecutions(caseId).then(setExecutions, (e: Error) => setError(e.message));
  }, [caseId]);

  return (
    <section>
      <h3>Previous reviews</h3>
      {error && <p className="error">Could not load previous reviews: {error}</p>}
      {!error && !executions && <p>Loading previous reviews…</p>}
      {executions?.length === 0 && <p>No reviews yet.</p>}
      {executions && executions.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Started</th>
              <th>Autonomy mode</th>
              <th>Status</th>
              <th>Recommendation</th>
              <th>Reviewer decision</th>
              <th>Completed</th>
            </tr>
          </thead>
          <tbody>
            {executions.map((e) => (
              <tr key={e.id}>
                <td>
                  <button className="link" onClick={() => onOpen(e.id)}>
                    {new Date(e.startedAt).toLocaleString()}
                  </button>
                </td>
                <td>{e.autonomyMode}</td>
                <td>{e.status}</td>
                <td>{e.recommendation ?? "—"}</td>
                <td>{e.reviewAction ?? "—"}</td>
                <td>{e.completedAt ? new Date(e.completedAt).toLocaleString() : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function CaseDetailView({
  caseId,
  onBack,
  onReviewStarted,
  onOpenExecution,
}: {
  caseId: string;
  onBack: () => void;
  onReviewStarted: (executionId: string) => void;
  onOpenExecution: (executionId: string) => void;
}) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) fetchCase(caseId).then(setDetail, (e: Error) => setError(e.message));
  }, [caseId, editing]);

  if (editing && detail) {
    return <CaseForm initial={detail} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />;
  }

  return (
    <div>
      <button onClick={onBack}>← All cases</button>
      {error && <p className="error">Could not load case: {error}</p>}
      {!error && !detail && <p>Loading case…</p>}
      {detail && (
        <>
          <h2>Case {detail.reference}</h2>
          {detail.demoScenario && <p className="notice">Demo scenario: {detail.demoScenario}</p>}
          {detail.demoFault && (
            <p className="warning">
              Synthetic demo fault <code>{detail.demoFault}</code>: when no model is configured, the stub model{" "}
              {DEMO_FAULT_DESCRIPTIONS[detail.demoFault]}. A real model never sees this marker.
            </p>
          )}
          <button onClick={() => setEditing(true)}>Edit case</button>
          <StartReview caseId={detail.id} onStarted={onReviewStarted} />
          <PastExecutions caseId={detail.id} onOpen={onOpenExecution} />
          <div className="grid">
            <Fields title="Customer profile" values={detail.customerProfile} />
            <Fields title="Identity" values={detail.identity} />
            <Fields title="Address" values={detail.address} />
            <Fields title="Employment" values={detail.employment} />
            <Fields title="Risk indicators" values={detail.riskIndicators} />
          </div>
          <section>
            <h3>Supporting documents</h3>
            <table>
              <thead>
                <tr>
                  <th>Type</th>
                  <th>File reference</th>
                  <th>Extraction</th>
                  <th>Issued</th>
                  <th>Expires</th>
                  <th>Extracted fields</th>
                </tr>
              </thead>
              <tbody>
                {detail.documents.map((d) => (
                  <tr key={d.id}>
                    <td>{d.documentType}</td>
                    <td>{d.fileReference}</td>
                    <td>{d.extractionStatus}</td>
                    <td>{d.metadata.issueDate ?? "—"}</td>
                    <td>{d.metadata.expiryDate ?? "—"}</td>
                    <td>
                      {Object.entries(d.metadata.extractedFields)
                        .map(([key, value]) => `${key}: ${value}`)
                        .join(", ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
