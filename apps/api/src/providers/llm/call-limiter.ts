import type { LlmProvider } from "./llm-provider";

/**
 * An in-process semaphore over `complete` calls: every provider wrapped by the same limiter shares its slots.
 * Waiting for a slot counts against the caller's signal, so an abort while queued gives up the place in the queue.
 */
export function createCallLimiter(maxConcurrent: number) {
  let active = 0;
  const queue: (() => void)[] = [];

  async function acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (active < maxConcurrent) {
      active++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const grant = () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = () => {
        queue.splice(queue.indexOf(grant), 1);
        reject(signal.reason);
      };
      queue.push(grant);
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  /** Hands the slot straight to the next caller in the queue, if any. */
  function release(): void {
    const next = queue.shift();
    if (next) next();
    else active--;
  }

  return {
    limit(provider: LlmProvider): LlmProvider {
      return {
        async complete(request, signal) {
          await acquire(signal);
          try {
            return await provider.complete(request, signal);
          } finally {
            release();
          }
        },
      };
    },
  };
}
