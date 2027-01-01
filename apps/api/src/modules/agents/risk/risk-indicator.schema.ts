import { AgentFindingSchema, type Employment, type RiskIndicators } from "@onboarding/contracts";
import { z } from "zod";
import { RISK_RULE_IDS, RISK_RULES_VERSION } from "./risk-rules";

export const RISK_INDICATOR_AGENT_ID = "risk_indicator";
export const RISK_INDICATOR_SCHEMA_VERSION = "risk_indicator.output.v1";

/** Input contract v1: the risk flags and the employment attributes the configured rules read. */
export interface RiskIndicatorInput {
  riskIndicators: RiskIndicators;
  employment: Pick<Employment, "status" | "industry" | "annualIncome">;
}

/** Rule IDs and the rules version are closed sets, so an output cannot cite a rule that is not configured. */
export const RiskIndicatorOutputSchema = z.object({
  rulesVersion: z.literal(RISK_RULES_VERSION),
  ruleResults: z.array(
    z.object({ ruleId: z.enum(RISK_RULE_IDS), outcome: z.enum(["triggered", "not_triggered", "inconclusive"]) }),
  ),
  findings: z.array(AgentFindingSchema.extend({ code: z.enum([...RISK_RULE_IDS, "RISK_RULE_INCONCLUSIVE"]) })),
});

export type RiskIndicatorOutput = z.infer<typeof RiskIndicatorOutputSchema>;
