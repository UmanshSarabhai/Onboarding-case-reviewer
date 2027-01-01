import type { CaseDetail, CaseExecution, DemoFault, Document } from "@onboarding/contracts";
import { FileText, FlaskConical, History, Pencil } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useBreadcrumbs } from "../../components/layout/breadcrumbs";
import { Badge, type BadgeTone } from "../../components/ui/Badge";
import { buttonStyles } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { Card } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { PageHeader } from "../../components/ui/PageHeader";
import { Skeleton } from "../../components/ui/Skeleton";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { Tabs } from "../../components/ui/Tabs";
import { fetchCase, fetchCaseExecutions } from "../../lib/api";
import { formatDateTime, humanize, labelFromKey } from "../../lib/format";
import { AUTONOMY_MODE_LABELS, StartReview } from "../executions/StartReview";

const DEMO_FAULT_DESCRIPTIONS: Record<DemoFault, string> = {
  provider_timeout: "never answers, so every Recommendation Agent attempt times out",
  malformed_output: "replies with an incomplete, invalid object, so every Recommendation Agent attempt is rejected",
};

const EXTRACTION_TONES: Record<Document["extractionStatus"], BadgeTone> = { pending: "neutral", extracted: "green", failed: "red" };

const TAB_IDS = ["overview", "documents", "reviews"] as const;

function formatValue(value: unknown): ReactNode {
  if (typeof value === "boolean") return value ? <Badge tone="red">Yes</Badge> : <span className="text-slate-500">No</span>;
  if (typeof value === "number") return value.toLocaleString();
  return String(value);
}

function Fields({ title, values }: { title: string; values: Record<string, unknown> }) {
  return (
    <Card title={title}>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        {Object.entries(values).map(([key, value]) => (
          <div key={key} className="min-w-0">
            <dt className="text-xs font-medium text-slate-500">{labelFromKey(key)}</dt>
            <dd className="mt-1 text-sm break-words text-slate-900">{formatValue(value)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Overview({ detail }: { detail: CaseDetail }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Fields title="Customer profile" values={detail.customerProfile} />
      <Fields title="Identity" values={{ ...detail.identity, documentType: humanize(detail.identity.documentType) }} />
      <Fields title="Address" values={detail.address} />
      <Fields title="Employment" values={{ ...detail.employment, status: humanize(detail.employment.status) }} />
      <Fields title="Risk indicators" values={detail.riskIndicators} />
    </div>
  );
}

function DocumentCard({ document: d }: { document: Document }) {
  const extracted = Object.entries(d.metadata.extractedFields);
  return (
    <Card
      title={humanize(d.documentType)}
      description={<span className="font-mono text-xs break-all">{d.fileReference}</span>}
      actions={<Badge tone={EXTRACTION_TONES[d.extractionStatus]}>{d.extractionStatus === "extracted" ? "Extracted" : `Extraction ${d.extractionStatus}`}</Badge>}
    >
      <dl className="grid grid-cols-2 gap-4">
        <div>
          <dt className="text-xs font-medium text-slate-500">Issued</dt>
          <dd className="mt-1 text-sm text-slate-900">{d.metadata.issueDate ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-slate-500">Expires</dt>
          <dd className="mt-1 text-sm text-slate-900">{d.metadata.expiryDate ?? "—"}</dd>
        </div>
      </dl>
      <h3 className="mt-5 text-xs font-medium text-slate-500">Extracted fields</h3>
      {extracted.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">None</p>
      ) : (
        <dl className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
          {extracted.map(([key, value]) => (
            <div key={key} className="flex justify-between gap-4 px-3 py-2">
              <dt className="font-mono text-xs leading-5 text-slate-500">{key}</dt>
              <dd className="text-right text-sm break-words text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

function Documents({ documents }: { documents: Document[] }) {
  if (documents.length === 0) {
    return (
      <Card>
        <EmptyState icon={FileText} title="No supporting documents" description="Edit the case to add synthetic document metadata." />
      </Card>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {documents.map((d) => (
        <DocumentCard key={d.id} document={d} />
      ))}
    </div>
  );
}

const REVIEW_COLUMNS = ["Started", "Status", "Autonomy mode", "Recommendation", "Reviewer decision", "Completed"];

function PastExecutions({ caseId }: { caseId: string }) {
  const navigate = useNavigate();
  const [executions, setExecutions] = useState<CaseExecution[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCaseExecutions(caseId).then(setExecutions, (e: Error) => setError(e.message));
  }, [caseId]);

  if (error) {
    return (
      <Callout tone="error" title="Could not load previous reviews">
        {error}
      </Callout>
    );
  }
  return (
    <Card title="Previous reviews" description="Each review runs against a snapshot of the case taken when it started." flush>
      {!executions ? (
        <div className="space-y-3 p-5" aria-busy>
          <span className="sr-only">Loading previous reviews…</span>
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      ) : executions.length === 0 ? (
        <EmptyState icon={History} title="No reviews yet" description="Start a review to have the agents assess this case." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/60 text-left text-xs text-slate-500">
                {REVIEW_COLUMNS.map((column) => (
                  <th key={column} scope="col" className="px-5 py-3 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {executions.map((e) => (
                <tr key={e.id} onClick={() => navigate(`/executions/${e.id}`)} className="cursor-pointer transition-colors hover:bg-slate-50">
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <Link to={`/executions/${e.id}`} onClick={(event) => event.stopPropagation()} className="font-medium text-indigo-600 hover:text-indigo-500">
                      {formatDateTime(e.startedAt)}
                    </Link>
                  </td>
                  <td className="px-5 py-3.5">
                    <StatusBadge status={e.status} />
                  </td>
                  <td className="px-5 py-3.5 text-slate-600">{AUTONOMY_MODE_LABELS[e.autonomyMode]}</td>
                  <td className="px-5 py-3.5 text-slate-900">{e.recommendation ? humanize(e.recommendation) : <span className="text-slate-500">—</span>}</td>
                  <td className="px-5 py-3.5 text-slate-900">{e.reviewAction ? humanize(e.reviewAction) : <span className="text-slate-500">—</span>}</td>
                  <td className="px-5 py-3.5 whitespace-nowrap text-slate-500">{e.completedAt ? formatDateTime(e.completedAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function LoadingCase() {
  return (
    <div aria-busy>
      <span className="sr-only">Loading case…</span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="mt-3 h-4 w-64" />
      <Skeleton className="mt-10 h-9 w-80" />
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-48 rounded-xl" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    </div>
  );
}

export function CaseDetailView() {
  const { caseId } = useParams() as { caseId: string };
  const [searchParams, setSearchParams] = useSearchParams();
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useBreadcrumbs([{ label: "Cases", to: "/" }, { label: detail?.reference ?? "Case" }]);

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
  if (!detail) return <LoadingCase />;

  const tab = TAB_IDS.find((id) => id === searchParams.get("tab")) ?? "overview";
  return (
    <>
      <PageHeader
        title={detail.reference}
        subtitle={detail.customerProfile.fullName}
        meta={
          detail.demoScenario && (
            <Badge icon={FlaskConical}>
              <span className="sr-only">Demo scenario: </span>
              {detail.demoScenario}
            </Badge>
          )
        }
        actions={
          <>
            <Link to={`/cases/${detail.id}/edit`} className={buttonStyles("secondary")}>
              <Pencil aria-hidden className="size-4" />
              Edit case
            </Link>
            <StartReview caseId={detail.id} />
          </>
        }
      />
      {detail.demoFault && (
        <Callout tone="warning" title="Synthetic demo fault" className="mb-6">
          <code className="font-mono text-xs">{detail.demoFault}</code>: when no model is configured, the stub model {DEMO_FAULT_DESCRIPTIONS[detail.demoFault]}. A
          real model never sees this marker.
        </Callout>
      )}
      <Tabs
        label="Case sections"
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "documents", label: "Documents", count: detail.documents.length },
          { id: "reviews", label: "Reviews" },
        ]}
        value={tab}
        onChange={(id) => setSearchParams({ tab: id }, { replace: true })}
      >
        {tab === "overview" && <Overview detail={detail} />}
        {tab === "documents" && <Documents documents={detail.documents} />}
        {tab === "reviews" && <PastExecutions caseId={detail.id} />}
      </Tabs>
    </>
  );
}
