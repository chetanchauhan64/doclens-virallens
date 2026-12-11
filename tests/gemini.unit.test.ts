import { afterEach, expect, it, vi } from "vitest";
import { createAi, retryProvider } from "@doclens/core/ai";
import { configSchema } from "@doclens/core/config";

const db = "postgresql://localhost/doclens_test";
const settings = configSchema.parse({ DATABASE_URL: db, GEMINI_API_KEY: "synthetic-gemini-key", TELEMETRY_ENABLED: "false" });

afterEach(() => vi.unstubAllGlobals());

it("selects model defaults for the configured provider and catches stale model settings", () => {
  expect(settings).toMatchObject({
    AI_PROVIDER: "gemini", CHAT_MODEL: "gemini-3.1-flash-lite", EMBEDDING_MODEL: "gemini-embedding-2",
  });
  expect(configSchema.parse({ DATABASE_URL: db, GEMINI_API_KEY: "", OPENAI_API_KEY: "synthetic" })).toMatchObject({
    AI_PROVIDER: "openai", CHAT_MODEL: "gpt-4.1-mini", EMBEDDING_MODEL: "text-embedding-3-small",
  });
  expect(configSchema.safeParse({ DATABASE_URL: db, GEMINI_API_KEY: "synthetic", EMBEDDING_MODEL: "text-embedding-3-small" }).success)
    .toBe(false);
});

it("keeps the key out of URLs and embeds queries and documents for the corresponding retrieval purpose", async () => {
  const vector = Array<number>(1536).fill(0.25);
  const fetchMock = vi.fn(async () => Response.json({ embeddings: [{ values: vector }] }));
  vi.stubGlobal("fetch", fetchMock);
  const ai = createAi(settings);
  expect(await ai.embed(["Sample document"])).toEqual([vector]);
  expect(await ai.embed(["Sample question"], undefined, "query")).toEqual([vector]);
  const [first, second] = fetchMock.mock.calls as unknown as [string, RequestInit][];
  expect(first?.[0]).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents");
  expect(new Headers(first?.[1].headers).get("x-goog-api-key")).toBe("synthetic-gemini-key");
  expect(first?.[1].redirect).toBe("error");
  expect(JSON.parse(String(first?.[1].body)).requests[0]).toMatchObject({
    content: { parts: [{ text: "title: none | text: Sample document" }] }, outputDimensionality: 1536,
  });
  await expect(ai.embed(["a".repeat(8001)])).rejects.toMatchObject({ code: "AI_INPUT_LIMIT", retryable: false });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(second?.[1].body)).requests[0].content.parts[0].text).toBe("task: question answering | query: Sample question");
});

it("accepts completed structured JSON and rejects non-final output and invalid embeddings", async () => {
  const request = { name: "verify_evidence", system: "Synthetic test", input: { prompt: "Test evidence" }, schema: { type: "object" }, maxTokens: 120 };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "thinking", thought: true }, { text: '{"supported":true}' }] } }] }))
    .mockResolvedValueOnce(Response.json({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: '{"supported":true}' }] } }] }))
    .mockResolvedValueOnce(Response.json({ embeddings: [{ values: [1] }] }));
  vi.stubGlobal("fetch", fetchMock);
  const ai = createAi(settings);
  await expect(ai.structured(request)).resolves.toEqual({ supported: true });
  await expect(ai.structured(request)).resolves.toBeNull();
  await expect(ai.embed(["Synthetic text"])).rejects.toMatchObject({ retryable: false });
  expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).generationConfig).toMatchObject({
    responseMimeType: "application/json", responseJsonSchema: { type: "object" },
  });
});

it("preserves provider retry guidance and cancellation during response body reads", async () => {
  const controller = new AbortController();
  const cancelled = new DOMException("Synthetic cancellation", "AbortError");
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({}, { status: 503, headers: { "Retry-After": "3" } }))
    .mockResolvedValueOnce({ json: async () => {
      controller.abort(cancelled);
      throw cancelled;
    } });
  vi.stubGlobal("fetch", fetchMock);
  const ai = createAi(settings);

  await expect(ai.embed(["Synthetic question"], undefined, "query")).rejects.toMatchObject({
    code: "AI_UNAVAILABLE", retryable: true, retryAfterMs: 3000,
  });
  await expect(ai.embed(["Synthetic question"], controller.signal, "query")).rejects.toBe(cancelled);
});

it("respects Gemini RetryInfo for a temporary embedding throttle and recognizes daily quota exhaustion", async () => {
  const limited = (quotaId: string) => Response.json({ error: { details: [
    { reason: "QUOTA_EXCEEDED" },
    { violations: [{ quotaId, quotaValue: "100" }] },
    { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "23.5s" },
  ] } }, { status: 429 });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(limited("EmbedRequestsPerMinutePerProject"))
    .mockResolvedValueOnce(limited("EmbedRequestsPerDayPerProject"));
  vi.stubGlobal("fetch", fetchMock);
  const ai = createAi(settings);
  await expect(ai.embed(["Synthetic text"])).rejects.toMatchObject({
    code: "AI_UNAVAILABLE", retryable: true, retryAfterMs: 23_500, httpStatus: 429,
  });
  await expect(ai.embed(["Synthetic text"])).rejects.toMatchObject({ code: "AI_QUOTA", retryable: false });
});

it("uses the configured fallback for one transient chat failure with the same structured request", async () => {
  const fallback = configSchema.parse({ DATABASE_URL: db, GEMINI_API_KEY: "synthetic-gemini-key", TELEMETRY_ENABLED: "false",
    GEMINI_FALLBACK_CHAT_MODEL: "gemini-3.5-flash-lite" });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"supported":true}' }] } }] }));
  vi.stubGlobal("fetch", fetchMock);
  const ai = createAi(fallback);
  const signal = new AbortController().signal;
  const schema = { type: "object", properties: { supported: { type: "boolean" } } };
  const input = { evidence: "Synthetic evidence." };

  const verify = () => retryProvider((retry) => ai.structured({
    name: "verify_evidence", system: "Verify synthetic evidence", input, schema, maxTokens: 120, signal, retry,
  }), signal);
  await expect(verify()).resolves.toEqual({ supported: true });
  expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/v1beta/models/gemini-3.1-flash-lite:generateContent",
    "/v1beta/models/gemini-3.5-flash-lite:generateContent",
  ]);
  for (const [, init] of fetchMock.mock.calls) {
    expect(JSON.parse(init.body)).toMatchObject({
      contents: [{ parts: [{ text: JSON.stringify(input) }] }], generationConfig: { responseJsonSchema: schema },
    });
  }

  fetchMock.mockClear().mockResolvedValueOnce(Response.json({}, { status: 403 }));
  await expect(verify()).rejects.toMatchObject({ code: "AI_ACCESS" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
