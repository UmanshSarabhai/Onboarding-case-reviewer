import type { CaseDetail, Finding } from "@onboarding/contracts";
import type { RecommendationInput } from "./recommendation.schema";

/** Builds the Recommendation Agent's input from the snapshot and the accepted findings only. */
export function buildRecommendationInput(snapshot: CaseDetail, findings: Finding[]): RecommendationInput {
  const sourceName = (sourceId: string) =>
    sourceId === "case" ? "application" : (snapshot.documents.find((doc) => doc.id === sourceId)?.documentType ?? "unknown");
  return {
    documentsProvided: snapshot.documents.map((doc) => doc.documentType),
    findings: findings.map((finding) => ({
      id: finding.id,
      agentId: finding.agentId,
      code: finding.code,
      severity: finding.severity,
      description: finding.description,
      evidence: finding.evidenceReferences.map((ref) => ({
        source: sourceName(ref.sourceId),
        field: ref.field,
        observedValue: ref.observedValue,
      })),
    })),
    ...(snapshot.demoFault ? { demoFault: snapshot.demoFault } : {}),
  };
}
