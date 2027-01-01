import {
  type CaseDetail,
  type CreateCaseRequest,
  type CustomerProfile,
  type Document,
  DocumentSchema,
  type Employment,
  EmploymentSchema,
  type Identity,
  IdentitySchema,
  type RiskIndicators,
} from "@onboarding/contracts";
import { FileText, Plus, Save, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { useBreadcrumbs } from "../../components/layout/breadcrumbs";
import { Button } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { Card } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { Checkbox, Field, Input, Select, Textarea } from "../../components/ui/forms";
import { PageHeader } from "../../components/ui/PageHeader";
import { useToast } from "../../components/ui/Toast";
import { createCase, updateCase } from "../../lib/api";
import { humanize } from "../../lib/format";

interface DocumentDraft {
  id?: string;
  documentType: Document["documentType"];
  fileReference: string;
  extractionStatus: Document["extractionStatus"];
  issueDate: string;
  expiryDate: string;
  /** Extracted fields as text, one `name: value` per line. */
  extractedText: string;
}

/** Form state: every input holds a string, so optional values are empty strings until submitted. */
interface Draft {
  customerProfile: CustomerProfile;
  identity: Identity;
  address: { line1: string; line2: string; city: string; postalCode: string; country: string };
  employment: { status: Employment["status"]; employerName: string; occupation: string; industry: string; annualIncome: string };
  riskIndicators: RiskIndicators;
  documents: DocumentDraft[];
}

const emptyDraft: Draft = {
  customerProfile: { fullName: "", dateOfBirth: "", nationality: "", email: "", phone: "" },
  identity: { documentType: "passport", documentNumber: "", issuingCountry: "", expiryDate: "" },
  address: { line1: "", line2: "", city: "", postalCode: "", country: "" },
  employment: { status: "employed", employerName: "", occupation: "", industry: "", annualIncome: "" },
  riskIndicators: { politicallyExposed: false, sanctionsScreeningHit: false, highRiskJurisdiction: false, adverseMedia: false },
  documents: [],
};

const emptyDocument: DocumentDraft = {
  documentType: "passport",
  fileReference: "synthetic://manual/document.pdf",
  extractionStatus: "extracted",
  issueDate: "",
  expiryDate: "",
  extractedText: "",
};

function toDraft(detail: CaseDetail): Draft {
  const { employerName = "", occupation = "", industry = "", annualIncome } = detail.employment;
  return {
    customerProfile: detail.customerProfile,
    identity: detail.identity,
    address: { ...detail.address, line2: detail.address.line2 ?? "" },
    employment: { status: detail.employment.status, employerName, occupation, industry, annualIncome: annualIncome?.toString() ?? "" },
    riskIndicators: detail.riskIndicators,
    documents: detail.documents.map((d) => ({
      id: d.id,
      documentType: d.documentType,
      fileReference: d.fileReference,
      extractionStatus: d.extractionStatus,
      issueDate: d.metadata.issueDate ?? "",
      expiryDate: d.metadata.expiryDate ?? "",
      extractedText: Object.entries(d.metadata.extractedFields)
        .map(([name, value]) => `${name}: ${value}`)
        .join("\n"),
    })),
  };
}

const optional = (value: string) => (value.trim() === "" ? undefined : value.trim());

function parseExtractedFields(text: string, documentNumber: number): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of text.split("\n").filter((l) => l.trim() !== "")) {
    const separator = line.indexOf(":");
    if (separator <= 0) throw new Error(`Document ${documentNumber}: each extracted field line must be "name: value"`);
    fields[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return fields;
}

/** Builds a request with every section, valid for both create and a full-section update. The API validates it. */
function toRequest(draft: Draft): CreateCaseRequest & { documents: { id?: string }[] } {
  const { employment, address } = draft;
  return {
    customerProfile: draft.customerProfile,
    identity: draft.identity,
    address: { ...address, line2: optional(address.line2) },
    employment: {
      status: employment.status,
      employerName: optional(employment.employerName),
      occupation: optional(employment.occupation),
      industry: optional(employment.industry),
      annualIncome: optional(employment.annualIncome) === undefined ? undefined : Number(employment.annualIncome),
    },
    riskIndicators: draft.riskIndicators,
    documents: draft.documents.map((d, i) => ({
      id: d.id,
      documentType: d.documentType,
      fileReference: d.fileReference,
      extractionStatus: d.extractionStatus,
      metadata: {
        issueDate: optional(d.issueDate),
        expiryDate: optional(d.expiryDate),
        extractedFields: parseExtractedFields(d.extractedText, i + 1),
      },
    })),
  };
}

/**
 * Reads the API's 400 message, a `z.prettifyError` listing of `✖ message` lines each followed by `→ at path`, into
 * messages by path, e.g. `customerProfile.email` or `documents[0].metadata.issueDate`.
 */
function fieldErrorsFrom(message: string): Record<string, string> {
  const errors: Record<string, string> = {};
  let last = "";
  for (const line of message.split("\n").map((l) => l.trim())) {
    if (line.startsWith("✖")) last = line.slice(1).trim();
    else if (line.startsWith("→ at ")) errors[line.slice("→ at ".length)] = last;
  }
  return errors;
}

function EnumSelect<T extends string>({ value, options, onChange }: { value: T; options: readonly T[]; onChange: (value: T) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((option) => (
        <option key={option} value={option}>
          {humanize(option)}
        </option>
      ))}
    </Select>
  );
}

const riskLabels: Record<keyof RiskIndicators, string> = {
  politicallyExposed: "Politically exposed person",
  sanctionsScreeningHit: "Sanctions screening hit",
  highRiskJurisdiction: "High-risk jurisdiction",
  adverseMedia: "Adverse media",
};

const grid = "grid gap-4 sm:grid-cols-2";

/** Creates a case, or edits `initial` when given. */
export function CaseForm({ initial }: { initial?: CaseDetail }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>(() => (initial ? toDraft(initial) : emptyDraft));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  useBreadcrumbs(
    initial
      ? [{ label: "Cases", to: "/" }, { label: initial.reference, to: `/cases/${initial.id}` }, { label: "Edit" }]
      : [{ label: "Cases", to: "/" }, { label: "New case" }],
  );

  const set = <K extends Exclude<keyof Draft, "documents">>(section: K, values: Partial<Draft[K]>) =>
    setDraft((d) => ({ ...d, [section]: { ...d[section], ...values } }));
  const setDocument = (index: number, values: Partial<DocumentDraft>) =>
    setDraft((d) => ({ ...d, documents: d.documents.map((doc, i) => (i === index ? { ...doc, ...values } : doc)) }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    let request: ReturnType<typeof toRequest>;
    try {
      request = toRequest(draft);
    } catch (e) {
      setError((e as Error).message);
      setFieldErrors({});
      return;
    }
    setSaving(true);
    setError(null);
    setFieldErrors({});
    (initial ? updateCase(initial.id, request) : createCase(request)).then(
      (saved) => {
        toast({ tone: "success", title: initial ? "Case saved" : "Case created", description: saved.reference });
        navigate(`/cases/${saved.id}`);
      },
      (e: Error) => {
        setError(e.message);
        setFieldErrors(fieldErrorsFrom(e.message));
        setSaving(false);
      },
    );
  };

  const { customerProfile: profile, identity, address, employment } = draft;
  return (
    <form onSubmit={submit}>
      <PageHeader
        title={initial ? `Edit case ${initial.reference}` : "New case"}
        subtitle={initial ? initial.customerProfile.fullName : "Enter a synthetic applicant for the agents to review."}
      />
      <div className="space-y-6">
        <Callout tone="warning" title="Synthetic data only">
          Enter synthetic data only. Do not enter real names, identity numbers, addresses, or documents.
        </Callout>
        {initial && <Callout>Reviews already started keep the case as it was when they started.</Callout>}

        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Customer profile">
            <div className={grid}>
              <Field label="Full name" error={fieldErrors["customerProfile.fullName"]} className="sm:col-span-2">
                <Input required value={profile.fullName} onChange={(e) => set("customerProfile", { fullName: e.target.value })} />
              </Field>
              <Field label="Date of birth" error={fieldErrors["customerProfile.dateOfBirth"]}>
                <Input required type="date" value={profile.dateOfBirth} onChange={(e) => set("customerProfile", { dateOfBirth: e.target.value })} />
              </Field>
              <Field label="Nationality" error={fieldErrors["customerProfile.nationality"]}>
                <Input required value={profile.nationality} onChange={(e) => set("customerProfile", { nationality: e.target.value })} />
              </Field>
              <Field label="Email" error={fieldErrors["customerProfile.email"]}>
                <Input required type="email" value={profile.email} onChange={(e) => set("customerProfile", { email: e.target.value })} />
              </Field>
              <Field label="Phone" error={fieldErrors["customerProfile.phone"]}>
                <Input required value={profile.phone} onChange={(e) => set("customerProfile", { phone: e.target.value })} />
              </Field>
            </div>
          </Card>

          <Card title="Identity">
            <div className={grid}>
              <Field label="Document type" error={fieldErrors["identity.documentType"]}>
                <EnumSelect
                  value={identity.documentType}
                  options={IdentitySchema.shape.documentType.options}
                  onChange={(documentType) => set("identity", { documentType })}
                />
              </Field>
              <Field label="Document number" error={fieldErrors["identity.documentNumber"]}>
                <Input required value={identity.documentNumber} onChange={(e) => set("identity", { documentNumber: e.target.value })} />
              </Field>
              <Field label="Issuing country" error={fieldErrors["identity.issuingCountry"]}>
                <Input required value={identity.issuingCountry} onChange={(e) => set("identity", { issuingCountry: e.target.value })} />
              </Field>
              <Field label="Expiry date" error={fieldErrors["identity.expiryDate"]}>
                <Input required type="date" value={identity.expiryDate} onChange={(e) => set("identity", { expiryDate: e.target.value })} />
              </Field>
            </div>
          </Card>

          <Card title="Address">
            <div className={grid}>
              <Field label="Line 1" error={fieldErrors["address.line1"]} className="sm:col-span-2">
                <Input required value={address.line1} onChange={(e) => set("address", { line1: e.target.value })} />
              </Field>
              <Field label="Line 2 (optional)" error={fieldErrors["address.line2"]} className="sm:col-span-2">
                <Input value={address.line2} onChange={(e) => set("address", { line2: e.target.value })} />
              </Field>
              <Field label="City" error={fieldErrors["address.city"]}>
                <Input required value={address.city} onChange={(e) => set("address", { city: e.target.value })} />
              </Field>
              <Field label="Postal code" error={fieldErrors["address.postalCode"]}>
                <Input required value={address.postalCode} onChange={(e) => set("address", { postalCode: e.target.value })} />
              </Field>
              <Field label="Country" error={fieldErrors["address.country"]}>
                <Input required value={address.country} onChange={(e) => set("address", { country: e.target.value })} />
              </Field>
            </div>
          </Card>

          <Card title="Employment">
            <div className={grid}>
              <Field label="Status" error={fieldErrors["employment.status"]}>
                <EnumSelect value={employment.status} options={EmploymentSchema.shape.status.options} onChange={(status) => set("employment", { status })} />
              </Field>
              <Field label="Employer (optional)" error={fieldErrors["employment.employerName"]}>
                <Input value={employment.employerName} onChange={(e) => set("employment", { employerName: e.target.value })} />
              </Field>
              <Field label="Occupation (optional)" error={fieldErrors["employment.occupation"]}>
                <Input value={employment.occupation} onChange={(e) => set("employment", { occupation: e.target.value })} />
              </Field>
              <Field label="Industry (optional)" error={fieldErrors["employment.industry"]}>
                <Input value={employment.industry} onChange={(e) => set("employment", { industry: e.target.value })} />
              </Field>
              <Field label="Annual income (optional)" error={fieldErrors["employment.annualIncome"]}>
                <Input type="number" min="0" value={employment.annualIncome} onChange={(e) => set("employment", { annualIncome: e.target.value })} />
              </Field>
            </div>
          </Card>
        </div>

        <Card title="Risk indicators">
          <div className={grid}>
            {(Object.keys(riskLabels) as (keyof RiskIndicators)[]).map((key) => (
              <Checkbox
                key={key}
                label={riskLabels[key]}
                checked={draft.riskIndicators[key]}
                onChange={(e) => set("riskIndicators", { [key]: e.target.checked })}
              />
            ))}
          </div>
        </Card>

        <Card title="Supporting documents" description="Synthetic metadata and extracted fields only; no file is uploaded.">
          {draft.documents.length === 0 && <EmptyState icon={FileText} title="No documents" description="Add the documents this applicant supplied." />}
          <div className="space-y-4">
            {draft.documents.map((d, i) => {
              const path = `documents[${i}]`;
              return (
                <fieldset key={d.id ?? `new-${i}`} className="relative rounded-lg border border-slate-200 p-4">
                  <legend className="float-left mb-4 py-1.5 text-sm font-semibold text-slate-900">Document {i + 1}</legend>
                  <Button
                    variant="danger"
                    size="sm"
                    icon={Trash2}
                    className="absolute top-4 right-4"
                    onClick={() => setDraft((draft) => ({ ...draft, documents: draft.documents.filter((_, j) => j !== i) }))}
                  >
                    Remove document
                  </Button>
                  <div className="clear-both grid gap-4 lg:grid-cols-2">
                    <div className={grid}>
                      <Field label="Type" error={fieldErrors[`${path}.documentType`]}>
                        <EnumSelect
                          value={d.documentType}
                          options={DocumentSchema.shape.documentType.options}
                          onChange={(documentType) => setDocument(i, { documentType })}
                        />
                      </Field>
                      <Field label="Extraction" error={fieldErrors[`${path}.extractionStatus`]}>
                        <EnumSelect
                          value={d.extractionStatus}
                          options={DocumentSchema.shape.extractionStatus.options}
                          onChange={(extractionStatus) => setDocument(i, { extractionStatus })}
                        />
                      </Field>
                      <Field label="File reference" error={fieldErrors[`${path}.fileReference`]} className="sm:col-span-2">
                        <Input required value={d.fileReference} onChange={(e) => setDocument(i, { fileReference: e.target.value })} />
                      </Field>
                      <Field label="Issue date (optional)" error={fieldErrors[`${path}.metadata.issueDate`]}>
                        <Input type="date" value={d.issueDate} onChange={(e) => setDocument(i, { issueDate: e.target.value })} />
                      </Field>
                      <Field label="Expiry date (optional)" error={fieldErrors[`${path}.metadata.expiryDate`]}>
                        <Input type="date" value={d.expiryDate} onChange={(e) => setDocument(i, { expiryDate: e.target.value })} />
                      </Field>
                    </div>
                    <Field
                      label="Extracted fields"
                      help="One name: value per line, e.g. fullName, dateOfBirth, documentNumber, line1, postalCode"
                      error={fieldErrors[`${path}.metadata.extractedFields`]}
                    >
                      <Textarea rows={7} value={d.extractedText} onChange={(e) => setDocument(i, { extractedText: e.target.value })} className="font-mono text-xs" />
                    </Field>
                  </div>
                </fieldset>
              );
            })}
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon={Plus}
            className="mt-4"
            onClick={() => setDraft((draft) => ({ ...draft, documents: [...draft.documents, emptyDocument] }))}
          >
            Add document
          </Button>
        </Card>

        {error && (
          <Callout tone="error" title="Could not save the case">
            {error}
          </Callout>
        )}
      </div>

      <div className="sticky bottom-0 -mx-8 mt-8 -mb-8 border-t border-slate-200 bg-white/90 px-8 py-4 backdrop-blur">
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => navigate(initial ? `/cases/${initial.id}` : "/")} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" icon={Save} loading={saving}>
            {saving ? "Saving…" : initial ? "Save changes" : "Create case"}
          </Button>
        </div>
      </div>
    </form>
  );
}
