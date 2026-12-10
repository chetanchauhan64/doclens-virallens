import { expect, it } from "vitest";
import { providerFailure } from "@doclens/core/ai";

it("separates OpenAI quota failures from retryable rate limits and model access errors", () => {
  expect(providerFailure(429, "credit_balance_exhausted")).toMatchObject({ code: "AI_QUOTA", retryable: false });
  expect(providerFailure(429, "project_spend_limit_exceeded")).toMatchObject({ code: "AI_QUOTA", retryable: false });
  expect(providerFailure(429, undefined, "insufficient_quota")).toMatchObject({ code: "AI_QUOTA", retryable: false });
  expect(providerFailure(429, "rate_limit_exceeded")).toMatchObject({ code: "AI_UNAVAILABLE", retryable: true });
  expect(providerFailure(403)).toMatchObject({ code: "AI_ACCESS", retryable: false });
});
