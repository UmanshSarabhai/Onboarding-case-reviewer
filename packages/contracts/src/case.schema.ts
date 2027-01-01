import { z } from "zod";

export const CustomerProfileSchema = z.object({
  fullName: z.string().min(1),
  dateOfBirth: z.iso.date(),
  nationality: z.string().min(1),
  email: z.email(),
  phone: z.string().min(1),
});

export const IdentitySchema = z.object({
  documentType: z.enum(["passport", "national_id", "driving_licence"]),
  documentNumber: z.string().min(1),
  issuingCountry: z.string().min(1),
  expiryDate: z.iso.date(),
});

export const AddressSchema = z.object({
  line1: z.string().min(1),
  line2: z.string().optional(),
  city: z.string().min(1),
  postalCode: z.string().min(1),
  country: z.string().min(1),
});

export const EmploymentSchema = z.object({
  status: z.enum(["employed", "self_employed", "unemployed", "retired", "student"]),
  employerName: z.string().optional(),
  occupation: z.string().optional(),
  industry: z.string().optional(),
  annualIncome: z.number().nonnegative().optional(),
});

export const RiskIndicatorsSchema = z.object({
  politicallyExposed: z.boolean(),
  sanctionsScreeningHit: z.boolean(),
  highRiskJurisdiction: z.boolean(),
  adverseMedia: z.boolean(),
});

export const DocumentSchema = z.object({
  id: z.uuid(),
  caseId: z.uuid(),
  documentType: z.enum(["passport", "national_id", "driving_licence", "proof_of_address", "payslip", "bank_statement"]),
  fileReference: z.string().min(1),
  extractionStatus: z.enum(["pending", "extracted", "failed"]),
  metadata: z.object({
    issueDate: z.iso.date().optional(),
    expiryDate: z.iso.date().optional(),
    extractedFields: z.record(z.string(), z.string()),
  }),
});

/**
 * A synthetic fault for a demo case: only the deterministic stub model acts it out, so failure paths can be shown
 * without a real model. It never enters a prompt, real providers ignore it, and only the seed sets it.
 */
export const DemoFaultSchema = z.enum(["provider_timeout", "malformed_output"]);

export const CaseSummarySchema = z.object({
  id: z.uuid(),
  reference: z.string().min(1),
  /** The demo scenario a seeded case illustrates; null for other cases. */
  demoScenario: z.string().nullable(),
  customerName: z.string().min(1),
  documentCount: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
});

export const CaseDetailSchema = z.object({
  id: z.uuid(),
  reference: z.string().min(1),
  // Defaults keep execution snapshots taken before these fields existed readable.
  demoScenario: z.string().nullable().default(null),
  demoFault: DemoFaultSchema.nullable().default(null),
  customerProfile: CustomerProfileSchema,
  identity: IdentitySchema,
  address: AddressSchema,
  employment: EmploymentSchema,
  riskIndicators: RiskIndicatorsSchema,
  documents: z.array(DocumentSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const CaseListResponseSchema = z.array(CaseSummarySchema);

/** A document as submitted in a request: synthetic metadata and extracted fields only. The server assigns the IDs. */
export const DocumentInputSchema = DocumentSchema.omit({ id: true, caseId: true });

/** The server assigns the case ID and reference. Unknown keys are rejected so a misspelt section is not silently dropped. */
export const CreateCaseRequestSchema = z.strictObject({
  customerProfile: CustomerProfileSchema,
  identity: IdentitySchema,
  address: AddressSchema,
  employment: EmploymentSchema,
  riskIndicators: RiskIndicatorsSchema,
  documents: z.array(DocumentInputSchema),
});

/**
 * Each section present replaces that section whole. `documents`, when present, replaces the document list: an entry
 * with an `id` updates that document, an entry without one adds a document, and documents left out are removed.
 */
export const UpdateCaseRequestSchema = z
  .strictObject({
    customerProfile: CustomerProfileSchema.optional(),
    identity: IdentitySchema.optional(),
    address: AddressSchema.optional(),
    employment: EmploymentSchema.optional(),
    riskIndicators: RiskIndicatorsSchema.optional(),
    documents: z.array(DocumentInputSchema.extend({ id: z.uuid().optional() })).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Provide at least one section to update");

export type CustomerProfile = z.infer<typeof CustomerProfileSchema>;
export type Identity = z.infer<typeof IdentitySchema>;
export type Address = z.infer<typeof AddressSchema>;
export type Employment = z.infer<typeof EmploymentSchema>;
export type RiskIndicators = z.infer<typeof RiskIndicatorsSchema>;
export type Document = z.infer<typeof DocumentSchema>;
export type DemoFault = z.infer<typeof DemoFaultSchema>;
export type CaseSummary = z.infer<typeof CaseSummarySchema>;
export type CaseDetail = z.infer<typeof CaseDetailSchema>;
export type DocumentInput = z.infer<typeof DocumentInputSchema>;
export type CreateCaseRequest = z.infer<typeof CreateCaseRequestSchema>;
export type UpdateCaseRequest = z.infer<typeof UpdateCaseRequestSchema>;
