import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { AgentError } from "@onboarding/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRecommendationAgent } from "../src/modules/agents/recommendation/recommendation.agent";
import {
  backoffDelay,
  DEFAULT_FAILURE_CONFIG,
  planRetry,
  type AgentPolicy,
  type FailureConfig,
} from "../src/modules/orchestration/failure-policy";
import { createCallLimiter } from "../src/providers/llm/call-limiter";
import { LlmProviderError, parseRetryAfter } from "../src/providers/llm/llm-error";
import { llmProviderFromEnv, MAX_CONCURRENT_LLM_CALLS, type ChatRequest, type LlmProvider } from "../src/providers/llm/llm-provider";
import { createOpenAiCompatibleProvider } from "../src/providers/llm/openai-compatible.provider";
import { agentContext } from "./snapshot";

const policy: AgentPolicy = { timeoutMs: 1_000, maxAttempts: 3, retryOnTimeout: true };
const config: Pick<FailureConfig, "backoff" | "maxRetryAfterMs" | "random"> = {
  backoff: { baseMs: 1_000, maxMs: 8_000 },
  maxRetryAfterMs: 30_000,
  random: () => 0.5,
};

const error = (code: string, extra: Partial<AgentError> = {}): AgentError => ({ code, message: code, retryable: true, ...extra });

describe("planRetry", () => {
  it("retries a transient provider failure with exponential backoff until the attempts run out", () => {
    const unavailable = error("PROVIDER_UNAVAILABLE");
    expect(planRetry([unavailable], policy, config)).toEqual({ delayMs: 750 });
    expect(planRetry([unavailable, unavailable], policy, config)).toEqual({ delayMs: 1_500 });
    expect(planRetry([unavailable, unavailable, unavailable], policy, config)).toBeNull();
  });

  it("jitters the backoff between half and all of the exponential ceiling, capped", () => {
    const low = { ...config, random: () => 0 };
    const high = { ...config, random: () => 1 };
    expect([1, 2, 3, 4, 5].map((retry) => backoffDelay(retry, low))).toEqual([500, 1_000, 2_000, 4_000, 4_000]);
    expect([1, 2, 3, 4, 5].map((retry) => backoffDelay(retry, high))).toEqual([1_000, 2_000, 4_000, 8_000, 8_000]);
  });

  it("waits at least as long as a rate-limited provider asks, and gives up when it asks too much", () => {
    expect(planRetry([error("RATE_LIMITED", { retryAfterMs: 5_000 })], policy, config)).toEqual({ delayMs: 5_000 });
    expect(planRetry([error("RATE_LIMITED", { retryAfterMs: 100 })], policy, config)).toEqual({ delayMs: 750 });
    expect(planRetry([error("RATE_LIMITED")], policy, config)).toEqual({ delayMs: 750 });
    expect(planRetry([error("RATE_LIMITED", { retryAfterMs: 60_000 })], policy, config)).toBeNull();
  });

  it("retries a timeout only when the policy permits", () => {
    expect(planRetry([error("TIMEOUT")], policy, config)).toEqual({ delayMs: 750 });
    expect(planRetry([error("TIMEOUT", { retryable: false })], { ...policy, retryOnTimeout: false }, config)).toBeNull();
  });

  it("allows one immediate repair attempt for invalid output, then fails even with attempts left", () => {
    const invalid = error("INVALID_OUTPUT");
    expect(planRetry([invalid], { ...policy, maxAttempts: 5 }, config)).toEqual({ delayMs: 0, repairOf: invalid });
    expect(planRetry([invalid, error("UNKNOWN_FINDING_REFERENCE")], { ...policy, maxAttempts: 5 }, config)).toBeNull();
    // A transient failure in between does not earn a second repair.
    expect(planRetry([invalid, error("PROVIDER_UNAVAILABLE"), error("UNRESOLVED_EVIDENCE")], { ...policy, maxAttempts: 5 }, config)).toBeNull();
  });

  it("never retries invalid input, an internal error, a rejected request, or the workflow deadline", () => {
    for (const code of ["INVALID_INPUT", "AGENT_EXCEPTION", "PROVIDER_REJECTED", "WORKFLOW_DEADLINE_EXCEEDED"]) {
      expect(planRetry([error(code)], policy, config)).toBeNull();
    }
  });

  it("follows the agent's retryable flag for a code it does not know", () => {
    expect(planRetry([error("SOMETHING_NEW")], policy, config)).toEqual({ delayMs: 750 });
    expect(planRetry([error("SOMETHING_NEW", { retryable: false })], policy, config)).toBeNull();
  });

  it("defaults to 30–60 second timeouts and 2–3 attempts", () => {
    expect(DEFAULT_FAILURE_CONFIG.defaultAgentPolicy).toMatchObject({ timeoutMs: 30_000, maxAttempts: 3 });
    expect(DEFAULT_FAILURE_CONFIG.agentPolicies.recommendation).toEqual({ timeoutMs: 60_000, maxAttempts: 2 });
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds or an HTTP date, and ignores anything else", () => {
    const now = Date.parse("2027-01-01T00:00:00Z");
    expect(parseRetryAfter("2", now)).toBe(2_000);
    expect(parseRetryAfter("Fri, 01 Jan 2027 00:00:07 GMT", now)).toBe(7_000);
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });
});

describe("provider failure classification", () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl: string;
  let respond: (response: ServerResponse) => void;

  beforeAll(async () => {
    server = createServer((request, response) => {
      request.resume();
      request.on("end", () => respond(response));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const request: ChatRequest = { system: "s", user: "u", responseSchema: { name: "r", schema: {} } };
  const complete = () =>
    createOpenAiCompatibleProvider({ baseUrl, apiKey: "test-key", model: "m" }).complete(request, new AbortController().signal);
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => (response: ServerResponse) =>
    response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));

  it("classifies 429 as a rate limit carrying the provider's Retry-After", async () => {
    respond = reply(429, { error: "slow down" }, { "retry-after": "2" });
    await expect(complete()).rejects.toMatchObject({ name: "LlmProviderError", code: "RATE_LIMITED", retryable: true, retryAfterMs: 2_000 });
  });

  it("classifies 5xx and a malformed body as a transient provider failure", async () => {
    respond = reply(503, { error: "unavailable" });
    await expect(complete()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true });
    respond = reply(200, { unexpected: true });
    await expect(complete()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true });
  });

  it("classifies any other 4xx as a rejected request that is not retried", async () => {
    respond = reply(401, { error: "bad key" });
    await expect(complete()).rejects.toMatchObject({ code: "PROVIDER_REJECTED", retryable: false });
  });

  it("classifies a network failure as transient", async () => {
    const closed = createOpenAiCompatibleProvider({ baseUrl: "http://127.0.0.1:1", apiKey: "k", model: "m" });
    await expect(closed.complete(request, new AbortController().signal)).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
  });

  it("caps concurrent model calls across every provider built from the environment", async () => {
    const held: ServerResponse[] = [];
    respond = (response) => held.push(response);
    const env = { LLM_BASE_URL: baseUrl, LLM_API_KEY: "k", LLM_MODEL: "m" };
    const providers = [llmProviderFromEnv(env)!, llmProviderFromEnv(env)!];
    const calls = [0, 1, 2, 3, 4].map((i) => providers[i % 2]!.complete(request, new AbortController().signal));

    const completion = { model: "m", choices: [{ message: { content: "{}" } }] };
    let maxHeld = 0;
    for (let answered = 0; answered < calls.length; answered++) {
      await expect.poll(() => held.length, { timeout: 5_000 }).toBeGreaterThan(0);
      // Give any request beyond the limit time to arrive before counting.
      await new Promise((resolve) => setTimeout(resolve, 50));
      maxHeld = Math.max(maxHeld, held.length);
      held.shift()!.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(completion));
    }
    await Promise.all(calls);
    expect(maxHeld).toBe(MAX_CONCURRENT_LLM_CALLS);
  });
});

describe("createCallLimiter", () => {
  function gatedProvider() {
    const pending: (() => void)[] = [];
    let active = 0;
    let maxActive = 0;
    const provider: LlmProvider = {
      complete: () =>
        new Promise((resolve) => {
          maxActive = Math.max(maxActive, ++active);
          pending.push(() => {
            active--;
            resolve({ content: "{}", model: "m" });
          });
        }),
    };
    return { provider, pending, maxActive: () => maxActive };
  }
  const request: ChatRequest = { system: "s", user: "u", responseSchema: { name: "r", schema: {} } };

  it("runs at most the limit at once and hands each freed slot to the next caller", async () => {
    const { provider, pending, maxActive } = gatedProvider();
    const limited = createCallLimiter(2).limit(provider);
    const calls = [1, 2, 3, 4, 5].map(() => limited.complete(request, new AbortController().signal));
    for (let i = 0; i < calls.length; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending.shift()!();
    }
    await Promise.all(calls);
    expect(maxActive()).toBe(2);
  });

  it("gives up a queued caller's place when its signal aborts", async () => {
    const { provider, pending } = gatedProvider();
    const limited = createCallLimiter(1).limit(provider);
    const first = limited.complete(request, new AbortController().signal);
    const controller = new AbortController();
    const queued = limited.complete(request, controller.signal);
    const third = limited.complete(request, new AbortController().signal);
    controller.abort(new Error("timed out while queued"));
    await expect(queued).rejects.toThrow("timed out while queued");

    await new Promise((resolve) => setTimeout(resolve, 5));
    pending.shift()!();
    await first;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(pending).toHaveLength(1);
    pending.shift()!();
    await third;
  });
});

describe("Recommendation Agent provider failures", () => {
  it("returns a failed result carrying the provider's error code, retryable flag, and retry guidance", async () => {
    const provider: LlmProvider = {
      complete: async () => {
        throw new LlmProviderError("RATE_LIMITED", "LLM request failed with HTTP 429", 1_500);
      },
    };
    expect(await createRecommendationAgent(provider).run({ documentsProvided: [], findings: [] }, agentContext)).toMatchObject({
      status: "failed",
      error: { code: "RATE_LIMITED", retryable: true, retryAfterMs: 1_500 },
    });
  });

  it("lets an abort propagate, so the supervisor classifies it as a timeout", async () => {
    const provider: LlmProvider = {
      complete: async () => {
        throw new DOMException("aborted", "AbortError");
      },
    };
    await expect(createRecommendationAgent(provider).run({ documentsProvided: [], findings: [] }, agentContext)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
