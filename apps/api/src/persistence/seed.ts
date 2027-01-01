import type { Address, CustomerProfile, DemoFault, Document, Employment, Identity, RiskIndicators } from "@onboarding/contracts";
import type pg from "pg";

// Every value below is synthetic. Fixed IDs keep the seed idempotent.
interface SeedCase {
  id: string;
  reference: string;
  /** Shown in the UI; the number is the scenario's place in the demo suite (ticket 12). */
  demoScenario: string;
  demoFault: DemoFault | null;
  customerProfile: CustomerProfile;
  identity: Identity;
  address: Address;
  employment: Employment;
  riskIndicators: RiskIndicators;
  documents: Omit<Document, "caseId">[];
}

const noRisk: RiskIndicators = {
  politicallyExposed: false,
  sanctionsScreeningHit: false,
  highRiskJurisdiction: false,
  adverseMedia: false,
};

export const seedCases: SeedCase[] = [
  {
    id: "c0000000-0000-4000-8000-000000000001",
    reference: "SYN-0001",
    demoScenario: "1. Clean case: all information consistent",
    demoFault: null,
    customerProfile: {
      fullName: "Synthetic Applicant Alpha",
      dateOfBirth: "1990-04-12",
      nationality: "ZZ",
      email: "alpha@example.test",
      phone: "+00 0000 000001",
    },
    identity: { documentType: "passport", documentNumber: "SYN-P-000001", issuingCountry: "ZZ", expiryDate: "2031-06-30" },
    address: { line1: "1 Example Street", city: "Testville", postalCode: "ZZ1 1ZZ", country: "ZZ" },
    employment: { status: "employed", employerName: "Example Widgets Ltd", occupation: "Analyst", industry: "Manufacturing", annualIncome: 42000 },
    riskIndicators: noRisk,
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000001",
        documentType: "passport",
        fileReference: "synthetic://SYN-0001/passport.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2021-06-30",
          expiryDate: "2031-06-30",
          extractedFields: { fullName: "Synthetic Applicant Alpha", dateOfBirth: "1990-04-12", documentNumber: "SYN-P-000001" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000002",
        documentType: "proof_of_address",
        fileReference: "synthetic://SYN-0001/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2026-11-15",
          extractedFields: { fullName: "Synthetic Applicant Alpha", line1: "1 Example Street", postalCode: "ZZ1 1ZZ" },
        },
      },
    ],
  },
  {
    id: "c0000000-0000-4000-8000-000000000002",
    reference: "SYN-0002",
    demoScenario: "2. Missing mandatory document (no proof of address)",
    demoFault: null,
    customerProfile: {
      fullName: "Synthetic Applicant Bravo",
      dateOfBirth: "1985-09-03",
      nationality: "ZZ",
      email: "bravo@example.test",
      phone: "+00 0000 000002",
    },
    identity: { documentType: "national_id", documentNumber: "SYN-N-000002", issuingCountry: "ZZ", expiryDate: "2029-01-31" },
    address: { line1: "22 Sample Road", line2: "Flat 3", city: "Mockford", postalCode: "ZZ2 2ZZ", country: "ZZ" },
    employment: { status: "self_employed", occupation: "Consultant", industry: "Professional services", annualIncome: 65000 },
    riskIndicators: noRisk,
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000003",
        documentType: "national_id",
        fileReference: "synthetic://SYN-0002/national-id.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2019-01-31",
          expiryDate: "2029-01-31",
          extractedFields: { fullName: "Synthetic Applicant Bravo", dateOfBirth: "1985-09-03", documentNumber: "SYN-N-000002" },
        },
      },
    ],
  },
  {
    id: "c0000000-0000-4000-8000-000000000003",
    reference: "SYN-0003",
    demoScenario: "Extra: several exceptions at once",
    demoFault: null,
    customerProfile: {
      fullName: "Synthetic Applicant Charlie",
      dateOfBirth: "1978-12-20",
      nationality: "ZZ",
      email: "charlie@example.test",
      phone: "+00 0000 000003",
    },
    identity: { documentType: "driving_licence", documentNumber: "SYN-D-000003", issuingCountry: "ZZ", expiryDate: "2030-03-15" },
    address: { line1: "7 Placeholder Avenue", city: "Fictown", postalCode: "ZZ3 3ZZ", country: "ZZ" },
    employment: { status: "employed", employerName: "Demo Trading Co", occupation: "Director", industry: "Import/export", annualIncome: 180000 },
    riskIndicators: { ...noRisk, highRiskJurisdiction: true },
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000004",
        documentType: "driving_licence",
        fileReference: "synthetic://SYN-0003/driving-licence.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2020-03-15",
          expiryDate: "2030-03-15",
          extractedFields: { fullName: "Synthetic Applicant Charlie", dateOfBirth: "1978-12-02", documentNumber: "SYN-D-000003" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000005",
        documentType: "bank_statement",
        fileReference: "synthetic://SYN-0003/bank-statement.pdf",
        extractionStatus: "pending",
        metadata: { issueDate: "2026-12-01", extractedFields: {} },
      },
    ],
  },
  {
    // Identity mismatches: the passport's name and number differ; the utility bill differs only in formatting.
    id: "c0000000-0000-4000-8000-000000000004",
    reference: "SYN-0004",
    demoScenario: "3. Identity mismatch (name and document number)",
    demoFault: null,
    customerProfile: {
      fullName: "Synthetic Applicant Delta",
      dateOfBirth: "1992-07-08",
      nationality: "ZZ",
      email: "delta@example.test",
      phone: "+00 0000 000004",
    },
    identity: { documentType: "passport", documentNumber: "SYN-P-000004", issuingCountry: "ZZ", expiryDate: "2032-02-28" },
    address: { line1: "4 Fixture Lane", city: "Stubton", postalCode: "ZZ4 4ZZ", country: "ZZ" },
    employment: { status: "employed", employerName: "Sample Logistics Ltd", occupation: "Planner", industry: "Logistics", annualIncome: 38000 },
    riskIndicators: noRisk,
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000006",
        documentType: "passport",
        fileReference: "synthetic://SYN-0004/passport.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2022-02-28",
          expiryDate: "2032-02-28",
          extractedFields: { fullName: "Synthetic Applicant Dalta", dateOfBirth: "1992-07-08", documentNumber: "SYN-P-000040" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000007",
        documentType: "proof_of_address",
        fileReference: "synthetic://SYN-0004/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2026-12-10",
          extractedFields: { fullName: "SYNTHETIC APPLICANT DELTA", line1: "4 Fixture Lane", postalCode: "zz44zz" },
        },
      },
    ],
  },
  {
    // Risk rules: politically exposed, adverse media, and a configured high-risk industry.
    id: "c0000000-0000-4000-8000-000000000005",
    reference: "SYN-0005",
    demoScenario: "5. High-risk indicators triggered",
    demoFault: null,
    customerProfile: {
      fullName: "Synthetic Applicant Echo",
      dateOfBirth: "1969-02-14",
      nationality: "ZZ",
      email: "echo@example.test",
      phone: "+00 0000 000005",
    },
    identity: { documentType: "national_id", documentNumber: "SYN-N-000005", issuingCountry: "ZZ", expiryDate: "2030-10-31" },
    address: { line1: "5 Dummy Close", city: "Examplebury", postalCode: "ZZ5 5ZZ", country: "ZZ" },
    employment: { status: "self_employed", occupation: "Proprietor", industry: "Gambling", annualIncome: 120000 },
    riskIndicators: { ...noRisk, politicallyExposed: true, adverseMedia: true },
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000008",
        documentType: "national_id",
        fileReference: "synthetic://SYN-0005/national-id.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2020-10-31",
          expiryDate: "2030-10-31",
          extractedFields: { fullName: "Synthetic Applicant Echo", dateOfBirth: "1969-02-14", documentNumber: "SYN-N-000005" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000009",
        documentType: "proof_of_address",
        fileReference: "synthetic://SYN-0005/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2026-12-05",
          extractedFields: { fullName: "Synthetic Applicant Echo", line1: "5 Dummy Close", postalCode: "ZZ5 5ZZ" },
        },
      },
    ],
  },
  {
    // The utility bill still shows a previous address: a discrepancy with a possible innocent explanation.
    id: "c0000000-0000-4000-8000-000000000006",
    reference: "SYN-0006",
    demoScenario: "4. Address discrepancy that may be explainable",
    demoFault: null,
    customerProfile: {
      fullName: "Synthetic Applicant Foxtrot",
      dateOfBirth: "1987-11-23",
      nationality: "ZZ",
      email: "foxtrot@example.test",
      phone: "+00 0000 000006",
    },
    identity: { documentType: "passport", documentNumber: "SYN-P-000006", issuingCountry: "ZZ", expiryDate: "2033-05-31" },
    address: { line1: "6 Specimen Row", city: "Samplebridge", postalCode: "ZZ6 6ZZ", country: "ZZ" },
    employment: { status: "employed", employerName: "Placeholder Foods Ltd", occupation: "Chef", industry: "Hospitality", annualIncome: 31000 },
    riskIndicators: noRisk,
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000010",
        documentType: "passport",
        fileReference: "synthetic://SYN-0006/passport.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2023-05-31",
          expiryDate: "2033-05-31",
          extractedFields: { fullName: "Synthetic Applicant Foxtrot", dateOfBirth: "1987-11-23", documentNumber: "SYN-P-000006" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000011",
        documentType: "proof_of_address",
        fileReference: "synthetic://SYN-0006/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2026-10-02",
          extractedFields: { fullName: "Synthetic Applicant Foxtrot", line1: "61 Former Terrace", postalCode: "ZZ9 6AA" },
        },
      },
    ],
  },
  {
    // Evidence the agents cannot decide: a date of birth in another format, and an industry that only mentions a configured one.
    id: "c0000000-0000-4000-8000-000000000007",
    reference: "SYN-0007",
    demoScenario: "6. Ambiguous evidence: agents report uncertainty",
    demoFault: null,
    customerProfile: {
      fullName: "Synthetic Applicant Golf",
      dateOfBirth: "1995-08-23",
      nationality: "ZZ",
      email: "golf@example.test",
      phone: "+00 0000 000007",
    },
    identity: { documentType: "passport", documentNumber: "SYN-P-000007", issuingCountry: "ZZ", expiryDate: "2034-01-31" },
    address: { line1: "7 Mock Street", city: "Testford", postalCode: "ZZ7 7ZZ", country: "ZZ" },
    employment: { status: "employed", employerName: "Example Studios Ltd", occupation: "Developer", industry: "Gambling software development", annualIncome: 54000 },
    riskIndicators: noRisk,
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000012",
        documentType: "passport",
        fileReference: "synthetic://SYN-0007/passport.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2024-01-31",
          expiryDate: "2034-01-31",
          extractedFields: { fullName: "Synthetic Applicant Golf", dateOfBirth: "23/08/1995", documentNumber: "SYN-P-000007" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000013",
        documentType: "proof_of_address",
        fileReference: "synthetic://SYN-0007/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2026-11-20",
          extractedFields: { fullName: "Synthetic Applicant Golf", line1: "7 Mock Street", postalCode: "ZZ7 7ZZ" },
        },
      },
    ],
  },
  {
    // Clean data. The demo fault makes the stub model hang, so each Recommendation Agent attempt times out.
    id: "c0000000-0000-4000-8000-000000000008",
    reference: "SYN-0008",
    demoScenario: "7. Agent failure: model provider times out (demo fault)",
    demoFault: "provider_timeout",
    customerProfile: {
      fullName: "Synthetic Applicant Hotel",
      dateOfBirth: "1991-03-05",
      nationality: "ZZ",
      email: "hotel@example.test",
      phone: "+00 0000 000008",
    },
    identity: { documentType: "national_id", documentNumber: "SYN-N-000008", issuingCountry: "ZZ", expiryDate: "2031-09-30" },
    address: { line1: "8 Sample Way", city: "Mockford", postalCode: "ZZ8 8ZZ", country: "ZZ" },
    employment: { status: "employed", employerName: "Sample Engineering Ltd", occupation: "Engineer", industry: "Construction", annualIncome: 47000 },
    riskIndicators: noRisk,
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000014",
        documentType: "national_id",
        fileReference: "synthetic://SYN-0008/national-id.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2021-09-30",
          expiryDate: "2031-09-30",
          extractedFields: { fullName: "Synthetic Applicant Hotel", dateOfBirth: "1991-03-05", documentNumber: "SYN-N-000008" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000015",
        documentType: "proof_of_address",
        fileReference: "synthetic://SYN-0008/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2026-11-28",
          extractedFields: { fullName: "Synthetic Applicant Hotel", line1: "8 Sample Way", postalCode: "ZZ8 8ZZ" },
        },
      },
    ],
  },
  {
    // Clean data. The demo fault makes the stub model reply with an incomplete, invalid object every time.
    id: "c0000000-0000-4000-8000-000000000009",
    reference: "SYN-0009",
    demoScenario: "8. Invalid output: malformed model reply (demo fault)",
    demoFault: "malformed_output",
    customerProfile: {
      fullName: "Synthetic Applicant India",
      dateOfBirth: "1979-06-17",
      nationality: "ZZ",
      email: "india@example.test",
      phone: "+00 0000 000009",
    },
    identity: { documentType: "passport", documentNumber: "SYN-P-000009", issuingCountry: "ZZ", expiryDate: "2030-12-31" },
    address: { line1: "9 Fixture Road", city: "Stubton", postalCode: "ZZ9 9ZZ", country: "ZZ" },
    employment: { status: "retired", annualIncome: 22000 },
    riskIndicators: noRisk,
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000016",
        documentType: "passport",
        fileReference: "synthetic://SYN-0009/passport.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2020-12-31",
          expiryDate: "2030-12-31",
          extractedFields: { fullName: "Synthetic Applicant India", dateOfBirth: "1979-06-17", documentNumber: "SYN-P-000009" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000017",
        documentType: "proof_of_address",
        fileReference: "synthetic://SYN-0009/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2026-12-03",
          extractedFields: { fullName: "Synthetic Applicant India", line1: "9 Fixture Road", postalCode: "ZZ9 9ZZ" },
        },
      },
    ],
  },
  {
    // Two identity documents disagree: the passport supports the application's date of birth, the driving licence does not.
    id: "c0000000-0000-4000-8000-000000000010",
    reference: "SYN-0010",
    demoScenario: "9. Conflicting results: identity documents disagree",
    demoFault: null,
    customerProfile: {
      fullName: "Synthetic Applicant Juliet",
      dateOfBirth: "1983-01-30",
      nationality: "ZZ",
      email: "juliet@example.test",
      phone: "+00 0000 000010",
    },
    identity: { documentType: "passport", documentNumber: "SYN-P-000010", issuingCountry: "ZZ", expiryDate: "2032-08-31" },
    address: { line1: "10 Example Parade", city: "Fictown", postalCode: "ZZ10 1ZZ", country: "ZZ" },
    employment: { status: "employed", employerName: "Demo Retail Ltd", occupation: "Manager", industry: "Retail", annualIncome: 45000 },
    riskIndicators: noRisk,
    documents: [
      {
        id: "d0000000-0000-4000-8000-000000000018",
        documentType: "passport",
        fileReference: "synthetic://SYN-0010/passport.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2022-08-31",
          expiryDate: "2032-08-31",
          extractedFields: { fullName: "Synthetic Applicant Juliet", dateOfBirth: "1983-01-30", documentNumber: "SYN-P-000010" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000019",
        documentType: "driving_licence",
        fileReference: "synthetic://SYN-0010/driving-licence.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2019-04-15",
          expiryDate: "2029-04-15",
          extractedFields: { fullName: "Synthetic Applicant Juliet", dateOfBirth: "1983-03-01", documentNumber: "SYN-D-000010" },
        },
      },
      {
        id: "d0000000-0000-4000-8000-000000000020",
        documentType: "proof_of_address",
        fileReference: "synthetic://SYN-0010/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2026-12-08",
          extractedFields: { fullName: "Synthetic Applicant Juliet", line1: "10 Example Parade", postalCode: "ZZ10 1ZZ" },
        },
      },
    ],
  },
];

/**
 * Inserts the synthetic cases. Rows that already exist keep their data; only their demo label and demo fault are
 * refreshed, so re-running is safe and cases seeded before those columns existed get them.
 */
export async function seed(pool: pg.Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const c of seedCases) {
      await client.query(
        `INSERT INTO cases (id, reference, customer_profile, identity, address, employment, risk_indicators, demo_scenario, demo_fault)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO UPDATE SET demo_scenario = EXCLUDED.demo_scenario, demo_fault = EXCLUDED.demo_fault`,
        [c.id, c.reference, c.customerProfile, c.identity, c.address, c.employment, c.riskIndicators, c.demoScenario, c.demoFault],
      );
      for (const d of c.documents) {
        await client.query(
          `INSERT INTO documents (id, case_id, document_type, file_reference, extraction_status, metadata)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [d.id, c.id, d.documentType, d.fileReference, d.extractionStatus, d.metadata],
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
