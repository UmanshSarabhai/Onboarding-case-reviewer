import type { CaseDetail } from "@onboarding/contracts";
import type { RiskIndicatorInput } from "./risk-indicator.schema";

/** Builds the Risk Indicator Agent's input from the case snapshot, passing only the fields its rules read. */
export function buildRiskIndicatorInput(snapshot: CaseDetail): RiskIndicatorInput {
  const { politicallyExposed, sanctionsScreeningHit, highRiskJurisdiction, adverseMedia } = snapshot.riskIndicators;
  return {
    riskIndicators: { politicallyExposed, sanctionsScreeningHit, highRiskJurisdiction, adverseMedia },
    employment: {
      status: snapshot.employment.status,
      industry: snapshot.employment.industry,
      annualIncome: snapshot.employment.annualIncome,
    },
  };
}
