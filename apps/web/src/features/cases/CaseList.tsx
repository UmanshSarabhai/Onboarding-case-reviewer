import type { CaseSummary } from "@onboarding/contracts";
import { FolderOpen, Plus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useBreadcrumbs } from "../../components/layout/breadcrumbs";
import { buttonStyles } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { Card } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { Input } from "../../components/ui/forms";
import { PageHeader } from "../../components/ui/PageHeader";
import { Skeleton } from "../../components/ui/Skeleton";
import { fetchCases } from "../../lib/api";
import { formatDateTime } from "../../lib/format";

const COLUMNS = ["Reference", "Applicant", "Demo scenario", "Documents", "Created"];

const matches = (c: CaseSummary, query: string) =>
  [c.reference, c.customerName, c.demoScenario ?? ""].some((text) => text.toLowerCase().includes(query.toLowerCase()));

function CaseTable({ cases }: { cases: CaseSummary[] }) {
  const navigate = useNavigate();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/60 text-left text-xs font-medium text-slate-500">
            {COLUMNS.map((column) => (
              <th key={column} scope="col" className="px-5 py-3 font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {cases.map((c) => (
            <tr key={c.id} onClick={() => navigate(`/cases/${c.id}`)} className="cursor-pointer transition-colors hover:bg-slate-50">
              <td className="px-5 py-3.5 whitespace-nowrap">
                <Link to={`/cases/${c.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-indigo-600 hover:text-indigo-500">
                  {c.reference}
                </Link>
              </td>
              <td className="px-5 py-3.5 text-slate-900">{c.customerName}</td>
              <td className="px-5 py-3.5 text-slate-600">{c.demoScenario ?? "—"}</td>
              <td className="px-5 py-3.5 text-slate-600 tabular-nums">{c.documentCount}</td>
              <td className="px-5 py-3.5 whitespace-nowrap text-slate-500">{formatDateTime(c.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LoadingRows() {
  return (
    <div className="divide-y divide-slate-100" aria-busy>
      <span className="sr-only">Loading cases…</span>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center gap-6 px-5 py-4">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-32" />
        </div>
      ))}
    </div>
  );
}

export function CaseList() {
  useBreadcrumbs([{ label: "Cases" }]);
  const [cases, setCases] = useState<CaseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    fetchCases().then(setCases, (e: Error) => setError(e.message));
  }, []);

  const shown = cases?.filter((c) => matches(c, query.trim()));
  const newCase = (
    <Link to="/cases/new" className={buttonStyles()}>
      <Plus aria-hidden className="size-4" />
      New case
    </Link>
  );

  return (
    <>
      <PageHeader title="Cases" subtitle="Synthetic onboarding applications ready for an agent review." actions={newCase} />
      {error ? (
        <Callout tone="error" title="Could not load cases">
          {error}
        </Callout>
      ) : (
        <Card flush>
          <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-3">
            <div className="relative w-full max-w-sm">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
              <Input type="search" aria-label="Search cases" placeholder="Search by reference, name or scenario" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
            </div>
            {shown && (
              <p className="text-sm whitespace-nowrap text-slate-500">
                {shown.length} of {cases?.length} cases
              </p>
            )}
          </div>
          {!shown ? (
            <LoadingRows />
          ) : cases?.length === 0 ? (
            <EmptyState icon={FolderOpen} title="No cases yet" description="Create a synthetic case to review it with the agents." action={newCase} />
          ) : shown.length === 0 ? (
            <EmptyState icon={Search} title="No matching cases" description={`Nothing matches “${query.trim()}”.`} />
          ) : (
            <CaseTable cases={shown} />
          )}
        </Card>
      )}
    </>
  );
}
