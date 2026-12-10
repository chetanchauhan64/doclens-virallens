import { AsyncLocalStorage } from "node:async_hooks";

type Usage = { calls: number; inputTokens: number; outputTokens: number };
export const requestUsage = new AsyncLocalStorage<Usage>();

export function recordUsage(operation: "embedding" | "generation" | "verification", inputTokens: number, outputTokens: number, latencyMs: number, enabled: boolean) {
  const usage = requestUsage.getStore();
  if (usage) {
    usage.calls++;
    usage.inputTokens += inputTokens;
    usage.outputTokens += outputTokens;
  } else if (enabled) {
    console.info(JSON.stringify({ event: "ai_usage", operation, inputTokens, outputTokens, latencyMs }));
  }
}
