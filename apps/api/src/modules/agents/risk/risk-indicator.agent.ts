import type { Agent } from "../agent";
import {
  RISK_INDICATOR_AGENT_ID,
  RISK_INDICATOR_SCHEMA_VERSION,
  type RiskIndicatorInput,
  type RiskIndicatorOutput,
} from "./risk-indicator.schema";
import { HIGH_RISK_INDUSTRY_RULE, INCOME_FOR_STATUS_RULE, INDICATOR_RULES, RISK_RULES_VERSION } from "./risk-rules";

type Finding = RiskIndicatorOutput["findings"][number];
type RuleResult = RiskIndicatorOutput["ruleResults"][number];

function normalise(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Applies each configured rule once; anything it cannot decide is reported as inconclusive rather than guessed. */
function evaluateRules(input: RiskIndicatorInput): Pick<RiskIndicatorOutput, "ruleResults" | "findings"> {
  const ruleResults: RuleResult[] = [];
  const findings: Finding[] = [];
  const inconclusive = (ruleId: RuleResult["ruleId"], reason: string, field: string, observedValue?: string) => {
    ruleResults.push({ ruleId, outcome: "inconclusive" });
    findings.push({
      code: "RISK_RULE_INCONCLUSIVE",
      severity: "low",
      description: `Rule ${ruleId} (${RISK_RULES_VERSION}) could not be decided: ${reason}`,
      evidenceReferences: [{ sourceId: "case", field, observedValue }],
    });
  };

  for (const rule of INDICATOR_RULES) {
    const triggered = input.riskIndicators[rule.indicator];
    ruleResults.push({ ruleId: rule.ruleId, outcome: triggered ? "triggered" : "not_triggered" });
    if (!triggered) continue;
    findings.push({
      code: rule.ruleId,
      severity: rule.severity,
      description: `${rule.description} (rule ${rule.ruleId}, ${RISK_RULES_VERSION})`,
      evidenceReferences: [{ sourceId: "case", field: `riskIndicators.${rule.indicator}`, observedValue: "true" }],
    });
  }

  const { status, industry, annualIncome } = input.employment;

  const industryRule = HIGH_RISK_INDUSTRY_RULE;
  if (!industryRule.appliesTo.includes(status)) {
    ruleResults.push({ ruleId: industryRule.ruleId, outcome: "not_triggered" });
  } else if (!industry?.trim()) {
    inconclusive(
      industryRule.ruleId,
      "the employment industry is not recorded.",
      industry === undefined ? "employment" : "employment.industry",
      industry,
    );
  } else {
    const padded = ` ${normalise(industry)} `;
    const mentioned = industryRule.industries.find((term) => padded.includes(` ${term} `));
    if (mentioned && normalise(industry) === mentioned) {
      ruleResults.push({ ruleId: industryRule.ruleId, outcome: "triggered" });
      findings.push({
        code: industryRule.ruleId,
        severity: industryRule.severity,
        description: `The applicant works in "${mentioned}", a configured high-risk industry (rule ${industryRule.ruleId}, ${RISK_RULES_VERSION}).`,
        evidenceReferences: [{ sourceId: "case", field: "employment.industry", observedValue: industry }],
      });
    } else if (mentioned) {
      inconclusive(
        industryRule.ruleId,
        `the industry mentions "${mentioned}" but does not exactly match a configured high-risk industry.`,
        "employment.industry",
        industry,
      );
    } else {
      ruleResults.push({ ruleId: industryRule.ruleId, outcome: "not_triggered" });
    }
  }

  const incomeRule = INCOME_FOR_STATUS_RULE;
  if (!incomeRule.statuses.includes(status)) {
    ruleResults.push({ ruleId: incomeRule.ruleId, outcome: "not_triggered" });
  } else if (annualIncome === undefined) {
    inconclusive(incomeRule.ruleId, `the annual income of a ${status} applicant is not recorded.`, "employment");
  } else if (annualIncome > incomeRule.maxAnnualIncome) {
    ruleResults.push({ ruleId: incomeRule.ruleId, outcome: "triggered" });
    findings.push({
      code: incomeRule.ruleId,
      severity: incomeRule.severity,
      description: `A ${status} applicant declares annual income above the configured ${incomeRule.maxAnnualIncome} (rule ${incomeRule.ruleId}, ${RISK_RULES_VERSION}).`,
      evidenceReferences: [
        { sourceId: "case", field: "employment.status", observedValue: status },
        { sourceId: "case", field: "employment.annualIncome", observedValue: String(annualIncome) },
      ],
    });
  } else {
    ruleResults.push({ ruleId: incomeRule.ruleId, outcome: "not_triggered" });
  }

  return { ruleResults, findings };
}

/** Applies only the configured rules in `risk-rules.ts`; no model is involved. */
export const riskIndicatorAgent: Agent<RiskIndicatorInput, RiskIndicatorOutput> = {
  id: RISK_INDICATOR_AGENT_ID,
  version: "1.0.0",
  promptVersion: "n/a",
  async run(input, context) {
    const started = performance.now();
    const output: RiskIndicatorOutput = { rulesVersion: RISK_RULES_VERSION, ...evaluateRules(input) };
    return {
      agentId: RISK_INDICATOR_AGENT_ID,
      executionId: context.executionId,
      status: "completed",
      output,
      durationMs: Math.round(performance.now() - started),
      promptVersion: "n/a",
      schemaVersion: RISK_INDICATOR_SCHEMA_VERSION,
    };
  },
};
