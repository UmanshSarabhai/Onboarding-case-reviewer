import type { Employment, FindingSeverity, RiskIndicators } from "@onboarding/contracts";

/**
 * The only risk rules the Risk Indicator Agent may apply. Values are synthetic prototype configuration, not real policy.
 * Changing any rule or threshold requires a new version.
 */
export const RISK_RULES_VERSION = "risk_rules.v1";

/** Each rule ID doubles as the code of the finding it raises. */
export const RISK_RULE_IDS = [
  "SANCTIONS_SCREENING_HIT",
  "POLITICALLY_EXPOSED_PERSON",
  "HIGH_RISK_JURISDICTION",
  "ADVERSE_MEDIA",
  "HIGH_RISK_INDUSTRY",
  "INCOME_INCONSISTENT_WITH_EMPLOYMENT",
] as const;
export type RiskRuleId = (typeof RISK_RULE_IDS)[number];

interface Rule {
  ruleId: RiskRuleId;
  severity: FindingSeverity;
}

/** Triggered when the case's boolean risk indicator is set. */
export const INDICATOR_RULES: (Rule & { indicator: keyof RiskIndicators; description: string })[] = [
  { ruleId: "SANCTIONS_SCREENING_HIT", indicator: "sanctionsScreeningHit", severity: "high", description: "Sanctions screening reported a hit." },
  { ruleId: "POLITICALLY_EXPOSED_PERSON", indicator: "politicallyExposed", severity: "high", description: "The applicant is flagged as politically exposed." },
  { ruleId: "HIGH_RISK_JURISDICTION", indicator: "highRiskJurisdiction", severity: "high", description: "The applicant is flagged as connected to a high-risk jurisdiction." },
  { ruleId: "ADVERSE_MEDIA", indicator: "adverseMedia", severity: "medium", description: "Adverse media was reported for the applicant." },
];

/** Triggered when a working applicant's industry exactly matches a configured high-risk industry. */
export const HIGH_RISK_INDUSTRY_RULE: Rule & { appliesTo: Employment["status"][]; industries: string[] } = {
  ruleId: "HIGH_RISK_INDUSTRY",
  severity: "medium",
  appliesTo: ["employed", "self_employed"],
  industries: ["gambling", "cryptocurrency exchange", "money services", "precious metals trading"],
};

/** Triggered when an applicant with a non-earning status declares income above the threshold. */
export const INCOME_FOR_STATUS_RULE: Rule & { statuses: Employment["status"][]; maxAnnualIncome: number } = {
  ruleId: "INCOME_INCONSISTENT_WITH_EMPLOYMENT",
  severity: "medium",
  statuses: ["unemployed", "student"],
  maxAnnualIncome: 50_000,
};
