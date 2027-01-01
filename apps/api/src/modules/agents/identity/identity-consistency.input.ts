import type { CaseDetail } from "@onboarding/contracts";
import { COMPARED_FIELDS, type IdentityConsistencyInput } from "./identity-consistency.schema";

/** Builds the Identity Consistency Agent's input from the case snapshot, passing only the attributes it compares. */
export function buildIdentityConsistencyInput(snapshot: CaseDetail): IdentityConsistencyInput {
  return {
    application: {
      fullName: snapshot.customerProfile.fullName,
      dateOfBirth: snapshot.customerProfile.dateOfBirth,
      documentType: snapshot.identity.documentType,
      documentNumber: snapshot.identity.documentNumber,
      line1: snapshot.address.line1,
      postalCode: snapshot.address.postalCode,
    },
    documents: snapshot.documents.map((doc) => ({
      id: doc.id,
      documentType: doc.documentType,
      extractedFields: Object.fromEntries(
        COMPARED_FIELDS.filter((field) => doc.metadata.extractedFields[field] !== undefined).map((field) => [
          field,
          doc.metadata.extractedFields[field],
        ]),
      ),
    })),
  };
}
