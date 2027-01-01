import type { CaseDetail, EvidenceReference } from "@onboarding/contracts";

/** True when the reference's dot path exists on the case (`sourceId: "case"`) or on the snapshot document it names. */
export function evidenceResolves(snapshot: CaseDetail, reference: EvidenceReference): boolean {
  let value: unknown =
    reference.sourceId === "case" ? snapshot : snapshot.documents.find((doc) => doc.id === reference.sourceId);
  if (value === undefined) return false;
  for (const key of reference.field.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return false;
    value = (value as Record<string, unknown>)[key];
  }
  return true;
}
