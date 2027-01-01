import type { CaseDetail } from "@onboarding/contracts";
import type { DocumentCompletenessInput } from "./document-completeness.schema";

const REQUIRED_SUPPORTING_DOCUMENT_TYPES = ["proof_of_address"] as const;

/** Builds the Document Completeness Agent's input from the case snapshot, passing only the fields its checks use. */
export function buildDocumentCompletenessInput(snapshot: CaseDetail, referenceDate: string): DocumentCompletenessInput {
  return {
    referenceDate,
    requiredDocumentTypes: [snapshot.identity.documentType, ...REQUIRED_SUPPORTING_DOCUMENT_TYPES],
    documents: snapshot.documents.map((doc) => ({
      id: doc.id,
      documentType: doc.documentType,
      metadata: { expiryDate: doc.metadata.expiryDate, extractedFields: doc.metadata.extractedFields },
    })),
  };
}
