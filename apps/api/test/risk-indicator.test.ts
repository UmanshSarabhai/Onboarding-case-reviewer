import { agentResultSchema, type CaseDetail } from "@onboarding/contracts";
import { describe, expect, it } from "vitest";
import { riskIndicatorAgent } from "../src/modules/agents/risk/risk-indicator.agent";
import { buildRiskIndicatorInput } from "../src/modules/agents/risk/risk-indicator.input";
import { RiskIndicatorOutputSchema } from "../src/modules/agents/risk/risk-indicator.schema";
import { RISK_RULE_IDS } from "../src/modules/agents/risk/risk-rules";
import { evidenceResolves } from "../src/modules/orchestration/evidence";
import { agentContext, snapshotOf } from "./snapshot";

async function review(snapshot: CaseDetail) {
  const result = await riskIndicatorAgent.run(buildRiskIndicatorInput(snapshot), agentContext);
  const parsed = agentResultSchema(RiskIndicatorOutputSchema).parse(result);
  if (parsed.status !== "completed") throw new Error("Expected a completed result");
  expect(parsed.output.rulesVersion).toBe("risk_rules.v1");
  expect(parsed.output.ruleResults.map((r) => r.ruleId)).toEqual([...RISK_RULE_IDS]);
  for (const finding of parsed.output.findings) {
    for (const reference of finding.evidenceReferences) expect(evidenceResolves(snapshot, reference)).toBe(true);
  }
  return parsed.output;
}

function outcomeOf(output: Awaited<ReturnType<typeof review>>, ruleId: string) {
  return output.ruleResults.find((r) => r.ruleId === ruleId)?.outcome;
}

describe("buildRiskIndicatorInput", () => {
  it("passes only the risk flags and the employment attributes the rules read", () => {
    expect(buildRiskIndicatorInput(snapshotOf("SYN-0001"))).toStrictEqual({
      riskIndicators: { politicallyExposed: false, sanctionsScreeningHit: false, highRiskJurisdiction: false, adverseMedia: false },
      employment: { status: "employed", industry: "Manufacturing", annualIncome: 42000 },
    });
  });

  it("is deterministic", () => {
    const snapshot = snapshotOf("SYN-0005");
    expect(buildRiskIndicatorInput(snapshot)).toStrictEqual(buildRiskIndicatorInput(snapshot));
  });
});

describe("riskIndicatorAgent", () => {
  it("evaluates every configured rule and reports nothing for a clean case", async () => {
    const output = await review(snapshotOf("SYN-0001"));
    expect(output.findings).toEqual([]);
    expect(output.ruleResults.every((r) => r.outcome === "not_triggered")).toBe(true);
  });

  it("reports each triggered indicator and a configured high-risk industry", async () => {
    const output = await review(snapshotOf("SYN-0005"));
    expect(output.findings.map((f) => [f.code, f.severity])).toEqual([
      ["POLITICALLY_EXPOSED_PERSON", "high"],
      ["ADVERSE_MEDIA", "medium"],
      ["HIGH_RISK_INDUSTRY", "medium"],
    ]);
    expect(output.findings[2]!.evidenceReferences).toEqual([
      { sourceId: "case", field: "employment.industry", observedValue: "Gambling" },
    ]);
  });

  it("reports a high-risk jurisdiction", async () => {
    const output = await review(snapshotOf("SYN-0003"));
    expect(output.findings).toEqual([
      expect.objectContaining({
        code: "HIGH_RISK_JURISDICTION",
        evidenceReferences: [{ sourceId: "case", field: "riskIndicators.highRiskJurisdiction", observedValue: "true" }],
      }),
    ]);
  });

  it("reports income above the configured threshold for a non-earning status, but not at it", async () => {
    const snapshot = snapshotOf("SYN-0001");
    snapshot.employment = { status: "student", annualIncome: 50_000 };
    expect(outcomeOf(await review(snapshot), "INCOME_INCONSISTENT_WITH_EMPLOYMENT")).toBe("not_triggered");

    snapshot.employment.annualIncome = 50_001;
    const output = await review(snapshot);
    expect(outcomeOf(output, "INCOME_INCONSISTENT_WITH_EMPLOYMENT")).toBe("triggered");
    expect(output.findings.map((f) => f.code)).toEqual(["INCOME_INCONSISTENT_WITH_EMPLOYMENT"]);
  });

  it("does not apply the industry rule to someone not working", async () => {
    const snapshot = snapshotOf("SYN-0001");
    snapshot.employment = { status: "retired", industry: "Gambling", annualIncome: 20_000 };
    const output = await review(snapshot);
    expect(outcomeOf(output, "HIGH_RISK_INDUSTRY")).toBe("not_triggered");
    expect(output.findings).toEqual([]);
  });

  describe("missing input", () => {
    it("reports a rule it cannot decide instead of treating it as clean", async () => {
      const snapshot = snapshotOf("SYN-0001");
      snapshot.employment = { status: "employed" };
      const output = await review(snapshot);
      expect(outcomeOf(output, "HIGH_RISK_INDUSTRY")).toBe("inconclusive");
      expect(output.findings).toEqual([
        expect.objectContaining({ code: "RISK_RULE_INCONCLUSIVE", severity: "low", evidenceReferences: [{ sourceId: "case", field: "employment" }] }),
      ]);
    });

    it("reports a non-earning applicant's missing income as inconclusive", async () => {
      const snapshot = snapshotOf("SYN-0001");
      snapshot.employment = { status: "unemployed" };
      const output = await review(snapshot);
      expect(outcomeOf(output, "INCOME_INCONSISTENT_WITH_EMPLOYMENT")).toBe("inconclusive");
      expect(output.findings.map((f) => f.code)).toEqual(["RISK_RULE_INCONCLUSIVE"]);
    });
  });

  describe("ambiguous input", () => {
    it("does not stretch a configured industry to a description that only mentions it", async () => {
      const snapshot = snapshotOf("SYN-0005");
      snapshot.employment.industry = "Online gambling software";
      const output = await review(snapshot);
      expect(outcomeOf(output, "HIGH_RISK_INDUSTRY")).toBe("inconclusive");
      expect(output.findings.map((f) => f.code)).toEqual(["POLITICALLY_EXPOSED_PERSON", "ADVERSE_MEDIA", "RISK_RULE_INCONCLUSIVE"]);
    });

    it("does not trigger on an industry outside the configured list", async () => {
      const snapshot = snapshotOf("SYN-0001");
      snapshot.employment.industry = "Casino-adjacent hospitality";
      expect(outcomeOf(await review(snapshot), "HIGH_RISK_INDUSTRY")).toBe("not_triggered");
    });
  });
});
