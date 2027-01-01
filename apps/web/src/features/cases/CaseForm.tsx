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
import { type FormEvent, type ReactNode, useState } from "react";
import { createCase, updateCase } from "../../lib/api";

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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Select<T extends string>({ value, options, onChange }: { value: T; options: readonly T[]; onChange: (value: T) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  );
}

const riskLabels: Record<keyof RiskIndicators, string> = {
  politicallyExposed: "Politically exposed person",
  sanctionsScreeningHit: "Sanctions screening hit",
  highRiskJurisdiction: "High-risk jurisdiction",
  adverseMedia: "Adverse media",
};

/** Creates a case, or edits `initial` when given. */
export function CaseForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: CaseDetail;
  onSaved: (caseId: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => (initial ? toDraft(initial) : emptyDraft));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      return;
    }
    setSaving(true);
    setError(null);
    (initial ? updateCase(initial.id, request) : createCase(request)).then(
      (saved) => onSaved(saved.id),
      (e: Error) => {
        setError(e.message);
        setSaving(false);
      },
    );
  };

  const { customerProfile: profile, identity, address, employment } = draft;
  return (
    <form onSubmit={submit}>
      <h2>{initial ? `Edit case ${initial.reference}` : "New case"}</h2>
      <p className="warning">
        Enter synthetic data only. Do not enter real names, identity numbers, addresses, or documents.
      </p>
      {initial && <p className="notice">Reviews already started keep the case as it was when they started.</p>}
      <div className="grid">
        <fieldset>
          <legend>Customer profile</legend>
          <Field label="Full name">
            <input required value={profile.fullName} onChange={(e) => set("customerProfile", { fullName: e.target.value })} />
          </Field>
          <Field label="Date of birth">
            <input required type="date" value={profile.dateOfBirth} onChange={(e) => set("customerProfile", { dateOfBirth: e.target.value })} />
          </Field>
          <Field label="Nationality">
            <input required value={profile.nationality} onChange={(e) => set("customerProfile", { nationality: e.target.value })} />
          </Field>
          <Field label="Email">
            <input required type="email" value={profile.email} onChange={(e) => set("customerProfile", { email: e.target.value })} />
          </Field>
          <Field label="Phone">
            <input required value={profile.phone} onChange={(e) => set("customerProfile", { phone: e.target.value })} />
          </Field>
        </fieldset>
        <fieldset>
          <legend>Identity</legend>
          <Field label="Document type">
            <Select
              value={identity.documentType}
              options={IdentitySchema.shape.documentType.options}
              onChange={(documentType) => set("identity", { documentType })}
            />
          </Field>
          <Field label="Document number">
            <input required value={identity.documentNumber} onChange={(e) => set("identity", { documentNumber: e.target.value })} />
          </Field>
          <Field label="Issuing country">
            <input required value={identity.issuingCountry} onChange={(e) => set("identity", { issuingCountry: e.target.value })} />
          </Field>
          <Field label="Expiry date">
            <input required type="date" value={identity.expiryDate} onChange={(e) => set("identity", { expiryDate: e.target.value })} />
          </Field>
        </fieldset>
        <fieldset>
          <legend>Address</legend>
          <Field label="Line 1">
            <input required value={address.line1} onChange={(e) => set("address", { line1: e.target.value })} />
          </Field>
          <Field label="Line 2 (optional)">
            <input value={address.line2} onChange={(e) => set("address", { line2: e.target.value })} />
          </Field>
          <Field label="City">
            <input required value={address.city} onChange={(e) => set("address", { city: e.target.value })} />
          </Field>
          <Field label="Postal code">
            <input required value={address.postalCode} onChange={(e) => set("address", { postalCode: e.target.value })} />
          </Field>
          <Field label="Country">
            <input required value={address.country} onChange={(e) => set("address", { country: e.target.value })} />
          </Field>
        </fieldset>
        <fieldset>
          <legend>Employment</legend>
          <Field label="Status">
            <Select value={employment.status} options={EmploymentSchema.shape.status.options} onChange={(status) => set("employment", { status })} />
          </Field>
          <Field label="Employer (optional)">
            <input value={employment.employerName} onChange={(e) => set("employment", { employerName: e.target.value })} />
          </Field>
          <Field label="Occupation (optional)">
            <input value={employment.occupation} onChange={(e) => set("employment", { occupation: e.target.value })} />
          </Field>
          <Field label="Industry (optional)">
            <input value={employment.industry} onChange={(e) => set("employment", { industry: e.target.value })} />
          </Field>
          <Field label="Annual income (optional)">
            <input type="number" min="0" value={employment.annualIncome} onChange={(e) => set("employment", { annualIncome: e.target.value })} />
          </Field>
        </fieldset>
        <fieldset>
          <legend>Risk indicators</legend>
          {(Object.keys(riskLabels) as (keyof RiskIndicators)[]).map((key) => (
            <label key={key} className="checkbox">
              <input type="checkbox" checked={draft.riskIndicators[key]} onChange={(e) => set("riskIndicators", { [key]: e.target.checked })} />{" "}
              {riskLabels[key]}
            </label>
          ))}
        </fieldset>
      </div>

      <h3>Supporting documents</h3>
      <p className="notice">Synthetic metadata and extracted fields only; no file is uploaded.</p>
      {draft.documents.map((d, i) => (
        <fieldset key={d.id ?? `new-${i}`}>
          <legend>Document {i + 1}</legend>
          <div className="grid">
            <div>
              <Field label="Type">
                <Select value={d.documentType} options={DocumentSchema.shape.documentType.options} onChange={(documentType) => setDocument(i, { documentType })} />
              </Field>
              <Field label="File reference">
                <input required value={d.fileReference} onChange={(e) => setDocument(i, { fileReference: e.target.value })} />
              </Field>
              <Field label="Extraction">
                <Select
                  value={d.extractionStatus}
                  options={DocumentSchema.shape.extractionStatus.options}
                  onChange={(extractionStatus) => setDocument(i, { extractionStatus })}
                />
              </Field>
              <Field label="Issue date (optional)">
                <input type="date" value={d.issueDate} onChange={(e) => setDocument(i, { issueDate: e.target.value })} />
              </Field>
              <Field label="Expiry date (optional)">
                <input type="date" value={d.expiryDate} onChange={(e) => setDocument(i, { expiryDate: e.target.value })} />
              </Field>
            </div>
            <Field label="Extracted fields (one name: value per line, e.g. fullName, dateOfBirth, documentNumber, line1, postalCode)">
              <textarea rows={6} value={d.extractedText} onChange={(e) => setDocument(i, { extractedText: e.target.value })} />
            </Field>
          </div>
          <button type="button" onClick={() => setDraft((draft) => ({ ...draft, documents: draft.documents.filter((_, j) => j !== i) }))}>
            Remove document
          </button>
        </fieldset>
      ))}
      <button type="button" onClick={() => setDraft((draft) => ({ ...draft, documents: [...draft.documents, emptyDocument] }))}>
        Add document
      </button>

      {error && <p className="error">Could not save the case: {error}</p>}
      <p>
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : initial ? "Save changes" : "Create case"}
        </button>{" "}
        <button type="button" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </p>
    </form>
  );
}
