/** How a provider call failed, as an agent error code the supervisor's retry policy understands. */
export type LlmFailureCode = "RATE_LIMITED" | "PROVIDER_UNAVAILABLE" | "PROVIDER_REJECTED";

/**
 * A classified provider failure. `RATE_LIMITED` (HTTP 429) carries the provider's retry guidance;
 * `PROVIDER_UNAVAILABLE` (5xx, network, malformed response body) is transient; `PROVIDER_REJECTED` (any other 4xx,
 * such as a bad key or request) will not succeed on retry. An abort is not one of these: it stays an `AbortError`.
 */
export class LlmProviderError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly code: LlmFailureCode,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "LlmProviderError";
    this.retryable = code !== "PROVIDER_REJECTED";
  }
}

/** Reads a `Retry-After` header, given either as seconds or as an HTTP date. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}
