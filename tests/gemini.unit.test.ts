import { afterEach, expect, it, vi } from "vitest";
import { createAi } from "@doclens/core/ai";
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
