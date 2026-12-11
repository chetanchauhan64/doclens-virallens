import { expect, it, vi } from "vitest";
import { providerFailure, retryProvider } from "@doclens/core/ai";

it("separates OpenAI quota failures from retryable rate limits and model access errors", () => {
  expect(providerFailure(429, "credit_balance_exhausted")).toMatchObject({ code: "AI_QUOTA", retryable: false });
  expect(providerFailure(429, "project_spend_limit_exceeded")).toMatchObject({ code: "AI_QUOTA", retryable: false });
  expect(providerFailure(429, undefined, "insufficient_quota")).toMatchObject({ code: "AI_QUOTA", retryable: false });
  expect(providerFailure(429, "rate_limit_exceeded")).toMatchObject({ code: "AI_UNAVAILABLE", retryable: true });
  expect(providerFailure(429, undefined, undefined, new Headers({ "Retry-After": "0" })).retryAfterMs).toBeUndefined();
  expect(providerFailure(403)).toMatchObject({ code: "AI_ACCESS", retryable: false });
});

it("keeps provider retry delays bounded and does not start a cancelled request", async () => {
  const limited = providerFailure(429, undefined, undefined, new Headers({ "Retry-After": "12" }));
  const request = vi.fn().mockRejectedValue(limited);
  expect(limited.retryAfterMs).toBe(12000);
  await expect(retryProvider(request, new AbortController().signal)).rejects.toBe(limited);
  expect(request).toHaveBeenCalledTimes(1);
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(retryProvider(request, cancelled.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(request).toHaveBeenCalledTimes(1);
});
