import { SearchX } from "lucide-react";
import { Link, Route, Routes, useParams } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { buttonStyles } from "./components/ui/Button";
import { EmptyState } from "./components/ui/EmptyState";
import { CaseDetailView } from "./features/cases/CaseDetailView";
import { CaseForm } from "./features/cases/CaseForm";
import { CaseList } from "./features/cases/CaseList";
import { EditCase } from "./features/cases/EditCase";
import { ExecutionView } from "./features/executions/ExecutionView";

function ExecutionPage() {
  const { executionId } = useParams() as { executionId: string };
  return <ExecutionView key={executionId} executionId={executionId} />;
}

function NotFound() {
  return (
    <EmptyState
      icon={SearchX}
      title="Page not found"
      description="There is nothing at this address."
      action={
        <Link to="/" className={buttonStyles("secondary")}>
          Go to cases
        </Link>
      }
    />
  );
}

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<CaseList />} />
        <Route path="cases/new" element={<CaseForm />} />
        <Route path="cases/:caseId" element={<CaseDetailView />} />
        <Route path="cases/:caseId/edit" element={<EditCase />} />
        <Route path="executions/:executionId" element={<ExecutionPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
