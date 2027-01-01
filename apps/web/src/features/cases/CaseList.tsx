import type { CaseSummary } from "@onboarding/contracts";
import { useEffect, useState } from "react";
import { fetchCases } from "../../lib/api";

export function CaseList({ onSelect, onCreate }: { onSelect: (caseId: string) => void; onCreate: () => void }) {
  const [cases, setCases] = useState<CaseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCases().then(setCases, (e: Error) => setError(e.message));
  }, []);

  if (error) return <p className="error">Could not load cases: {error}</p>;
  if (!cases) return <p>Loading cases…</p>;

  return (
    <section>
      <h2>Cases</h2>
      <button onClick={onCreate}>New case</button>
      <table>
        <thead>
          <tr>
            <th>Reference</th>
            <th>Demo scenario</th>
            <th>Customer</th>
            <th>Documents</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={c.id}>
              <td>
                <button className="link" onClick={() => onSelect(c.id)}>
                  {c.reference}
                </button>
              </td>
              <td>{c.demoScenario ?? "—"}</td>
              <td>{c.customerName}</td>
              <td>{c.documentCount}</td>
              <td>{new Date(c.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
