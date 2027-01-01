import type { AgentError } from "@onboarding/contracts";
import { RECOMMENDATION_AGENT_ID } from "../agents/recommendation/recommendation.schema";

/** How one agent's attempts are bounded. */
export interface AgentPolicy {
  /** Budget for one attempt, including any wait for an LLM call slot. */
  timeoutMs: number;
  /** Total attempts, including the first. */
  maxAttempts: number;
  retryOnTimeout: boolean;
}

export interface FailureConfig {
  defaultAgentPolicy: AgentPolicy;
  /** Per-agent overrides of the default policy, by agent ID. */
  agentPolicies: Record<string, Partial<AgentPolicy>>;
  /** Exponential backoff for transient failures, rate limits, and timeouts. */
  backoff: { baseMs: number; maxMs: number };
  /** A rate limit asking for a longer wait than this ends the retries rather than being ignored. */
  maxRetryAfterMs: number;
  /** Budget for one `run` of the graph, up to its end or its pause for human review. */
  workflowDeadlineMs: number;
  /** Waits between attempts; returns early when `signal` aborts. Tests replace it so they never really wait. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  random: () => number;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * Starting values to tune, not production settings. The worst case fits inside the deadline: three 30 s analysis
 * attempts run in parallel, then two 60 s recommendation attempts, plus backoff.
 */
export const DEFAULT_FAILURE_CONFIG: FailureConfig = {
  defaultAgentPolicy: { timeoutMs: 30_000, maxAttempts: 3, retryOnTimeout: true },
  agentPolicies: { [RECOMMENDATION_AGENT_ID]: { timeoutMs: 60_000, maxAttempts: 2 } },
  backoff: { baseMs: 1_000, maxMs: 8_000 },
  maxRetryAfterMs: 30_000,
  workflowDeadlineMs: 5 * 60_000,
  sleep,
  random: Math.random,
};

/**
 * Used by the server when no model is configured. The deterministic stub answers at once, so a real model's 60 s
 * budget would only make the provider-timeout demo case wait two minutes; a real provider always gets the default.
 */
export const STUB_FAILURE_CONFIG: Partial<FailureConfig> = {
  agentPolicies: { [RECOMMENDATION_AGENT_ID]: { timeoutMs: 5_000, maxAttempts: 2 } },
};

export function agentPolicy(config: FailureConfig, agentId: string): AgentPolicy {
  return { ...config.defaultAgentPolicy, ...config.agentPolicies[agentId] };
}

/** The failure classes of spec §5.8. A business finding is not a failure: it is a completed result. */
export type FailureClass = "transient" | "rate_limit" | "timeout" | "invalid_output" | "invalid_input" | "deadline" | "internal";

const FAILURE_CLASSES: Record<string, FailureClass> = {
  PROVIDER_UNAVAILABLE: "transient",
  // An attempt left unfinished by an earlier run of the node, for example before a restart.
  INTERRUPTED_BY_RESTART: "transient",
  RATE_LIMITED: "rate_limit",
  TIMEOUT: "timeout",
  INVALID_OUTPUT: "invalid_output",
  UNRESOLVED_EVIDENCE: "invalid_output",
  UNKNOWN_FINDING_REFERENCE: "invalid_output",
  INVALID_INPUT: "invalid_input",
  WORKFLOW_DEADLINE_EXCEEDED: "deadline",
  PROVIDER_REJECTED: "internal",
  AGENT_EXCEPTION: "internal",
};

/** Classifies by error code; a code the supervisor does not know falls back to the agent's `retryable` flag. */
export function failureClass(error: AgentError): FailureClass {
  return FAILURE_CLASSES[error.code] ?? (error.retryable ? "transient" : "internal");
}

/** Invalid output gets one repair attempt, however many attempts the policy allows. */
const MAX_REPAIRS = 1;

/** The next attempt after a failure: how long to wait, and the rejected output's error if it is a repair. */
export interface Retry {
  delayMs: number;
  repairOf?: AgentError;
}

/** Decides whether another attempt follows the failed attempts so far (oldest first), and after what delay. */
export function planRetry(
  failures: AgentError[],
  policy: AgentPolicy,
  config: Pick<FailureConfig, "backoff" | "maxRetryAfterMs" | "random">,
): Retry | null {
  const last = failures.at(-1)!;
  if (failures.length >= policy.maxAttempts) return null;
  const backoff = () => backoffDelay(failures.length, config);
  switch (failureClass(last)) {
    case "transient":
      return { delayMs: backoff() };
    case "rate_limit": {
      const retryAfterMs = last.retryAfterMs ?? 0;
      return retryAfterMs > config.maxRetryAfterMs ? null : { delayMs: Math.max(backoff(), retryAfterMs) };
    }
    case "timeout":
      return policy.retryOnTimeout ? { delayMs: backoff() } : null;
    case "invalid_output":
      return failures.filter((f) => failureClass(f) === "invalid_output").length > MAX_REPAIRS ? null : { delayMs: 0, repairOf: last };
    default:
      return null;
  }
}

/** Exponential backoff with jitter: between half and all of `baseMs * 2^(retry - 1)`, capped at `maxMs`. */
export function backoffDelay(retry: number, config: Pick<FailureConfig, "backoff" | "random">): number {
  const ceiling = Math.min(config.backoff.maxMs, config.backoff.baseMs * 2 ** (retry - 1));
  return Math.round(ceiling / 2 + (config.random() * ceiling) / 2);
}
