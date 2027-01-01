import type { CaseDetail } from "@onboarding/contracts";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { Callout } from "../../components/ui/Callout";
import { Skeleton } from "../../components/ui/Skeleton";
import { fetchCase } from "../../lib/api";
import { CaseForm } from "./CaseForm";

export function EditCase() {
  const { caseId } = useParams() as { caseId: string };
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCase(caseId).then(setDetail, (e: Error) => setError(e.message));
  }, [caseId]);

  if (error) {
    return (
      <Callout tone="error" title="Could not load case">
        {error}
      </Callout>
    );
  }
  if (!detail) {
    return (
      <div aria-busy>
        <span className="sr-only">Loading case…</span>
        <Skeleton className="h-8 w-56" />
        <Skeleton className="mt-8 h-64 rounded-xl" />
      </div>
    );
  }
  return <CaseForm initial={detail} />;
}
