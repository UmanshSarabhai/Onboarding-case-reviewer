import { useState } from "react";
import { CaseDetailView } from "./features/cases/CaseDetailView";
import { CaseForm } from "./features/cases/CaseForm";
import { CaseList } from "./features/cases/CaseList";
import { ExecutionView } from "./features/executions/ExecutionView";

export function App() {
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [executionId, setExecutionId] = useState<string | null>(null);
  const [creatingCase, setCreatingCase] = useState(false);

  const caseCreated = (caseId: string) => {
    setCreatingCase(false);
    setSelectedCaseId(caseId);
  };

  return (
    <main>
      <h1>Onboarding Case Reviewer</h1>
      <p className="notice">Synthetic data only. No real banking actions are performed.</p>
      {executionId ? (
        <ExecutionView executionId={executionId} onBack={() => setExecutionId(null)} />
      ) : selectedCaseId ? (
        <CaseDetailView
          caseId={selectedCaseId}
          onBack={() => setSelectedCaseId(null)}
          onReviewStarted={setExecutionId}
          onOpenExecution={setExecutionId}
        />
      ) : creatingCase ? (
        <CaseForm onSaved={caseCreated} onCancel={() => setCreatingCase(false)} />
      ) : (
        <CaseList onSelect={setSelectedCaseId} onCreate={() => setCreatingCase(true)} />
      )}
    </main>
  );
}
