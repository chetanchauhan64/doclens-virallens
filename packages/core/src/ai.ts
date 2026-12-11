import { setTimeout as delay } from "node:timers/promises";
import OpenAI from "openai";
import { z } from "zod";
import pgvector from "pgvector";
import { recordUsage } from "./telemetry.js";
import type { Config } from "./config.js";

export type ProviderFailure = "AI_QUOTA" | "AI_ACCESS" | "AI_INPUT_LIMIT" | "AI_UNAVAILABLE";

const failureMessage: Record<ProviderFailure, string> = {
  AI_QUOTA: "The AI provider project has reached a quota or spending limit. Check its credits and limits before retrying.",
  AI_ACCESS: "The AI provider project could not access the configured model. Check its key and model permissions.",
  AI_INPUT_LIMIT: "The input exceeds the AI provider’s indexing limit. Use a shorter document or question.",
  AI_UNAVAILABLE: "The AI provider could not complete the request. Try again shortly.",
};

export class ProviderError extends Error {
  constructor(public retryable: boolean, public code: ProviderFailure = "AI_UNAVAILABLE", public retryAfterMs?: number,
    public httpStatus?: number) {
    super(failureMessage[code]);
  }
}

export async function retryProvider<T>(request: (retry: boolean) => Promise<T>, signal: AbortSignal,
  { maxRetryAfterMs = 5000, throttleDelayMs = 1000 } = {}): Promise<T> {
  signal.throwIfAborted();
  try {
    return await request(false);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof ProviderError) || !error.retryable) throw error;
    const wait = error.retryAfterMs ?? (error.httpStatus === 429 ? throttleDelayMs : 1000);
    if (wait > maxRetryAfterMs) throw error;
    await delay(Math.max(1000, wait) + Math.floor(Math.random() * 250), undefined, { signal });
    signal.throwIfAborted();
    return request(true);
  }
}

export type StructuredRequest = {
  name: string;
  system: string;
  input: unknown;
  schema: Record<string, unknown>;
  maxTokens: number;
  signal?: AbortSignal;
  retry?: boolean;
};

export type EmbeddingPurpose = "document" | "query";

export interface Ai {
  embed(texts: string[], signal?: AbortSignal, purpose?: EmbeddingPurpose): Promise<number[][]>;
  structured(request: StructuredRequest): Promise<unknown>;
}

export function validVector(vector: unknown): vector is number[] {
  return Array.isArray(vector) && vector.length === 1536 &&
    vector.every((value) => typeof value === "number" && Number.isFinite(Math.fround(value))) &&
    vector.some((value) => Math.fround(value) !== 0);
}

export function sqlVector(vector: unknown) {
  if (!validVector(vector)) throw new ProviderError(false);
  return pgvector.toSql(vector);
}

const quotaCodes = new Set([
  "insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached",
  "api_key_spend_limit_exceeded", "project_spend_limit_exceeded",
  "organization_spend_limit_exceeded", "organization_usage_limit_exceeded",
]);

function retryAfter(headers?: Headers) {
  const value = headers?.get("retry-after")?.trim();
  if (!value) return undefined;
  const milliseconds = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isNaN(milliseconds) ? undefined : Math.max(0, milliseconds);
}

export function providerFailure(status?: number, code?: string | null, type?: string | null, headers?: Headers, retryDelayMs?: number) {
  if (status === 429 && (quotaCodes.has(code ?? "") || quotaCodes.has(type ?? ""))) {
    return new ProviderError(false, "AI_QUOTA", undefined, status);
  }
  if (status === 401 || status === 403 || status === 404) return new ProviderError(false, "AI_ACCESS", undefined, status);
  const headerDelay = retryAfter(headers);
  const wait = retryDelayMs === undefined ? headerDelay : Math.max(retryDelayMs, headerDelay ?? 0);
  return new ProviderError(!status || [408, 409, 429].includes(status) || status >= 500,
    "AI_UNAVAILABLE", status === 429 && wait === 0 ? undefined : wait, status);
}

function safeFailure(error: unknown) {
  if (error instanceof ProviderError) return error;
  if (error instanceof OpenAI.APIError) return providerFailure(error.status, error.code, error.type, error.headers);
  return providerFailure();
}

function openAi(settings: Config): Ai {
  if (!settings.OPENAI_API_KEY?.trim()) throw new Error("OPENAI_API_KEY is required to start the API and ingestion worker.");
  const client = new OpenAI({ apiKey: settings.OPENAI_API_KEY, timeout: 25000, maxRetries: 0, logLevel: "off" });
  return {
    async embed(texts, signal) {
      const start = performance.now();
      try {
        const result = await client.embeddings.create({
          model: settings.EMBEDDING_MODEL, dimensions: settings.EMBEDDING_DIMENSIONS, encoding_format: "float", input: texts,
        }, { signal });
        recordUsage("embedding", result.usage.prompt_tokens, 0, Math.round(performance.now() - start), settings.TELEMETRY_ENABLED);
        const data = result.data.sort((a, b) => a.index - b.index);
        if (data.length !== texts.length || !data.every(({ index, embedding }, n) => index === n && validVector(embedding))) {
          throw new ProviderError(false);
        }
        return data.map(({ embedding }) => embedding);
      } catch (error) {
        throw safeFailure(error);
      }
    },
    async structured(request) {
      const start = performance.now();
      try {
        const result = await client.chat.completions.create({
          model: settings.CHAT_MODEL,
          store: false,
          max_completion_tokens: request.maxTokens,
          messages: [{ role: "system", content: request.system }, { role: "user", content: JSON.stringify(request.input) }],
          response_format: { type: "json_schema", json_schema: { name: request.name, strict: true, schema: request.schema } },
        }, { signal: request.signal });
        if (result.usage) recordUsage(request.name === "verify_evidence" ? "verification" : "generation",
          result.usage.prompt_tokens, result.usage.completion_tokens, Math.round(performance.now() - start), settings.TELEMETRY_ENABLED);
        const choice = result.choices[0];
        if (choice?.finish_reason !== "stop" || !choice.message.content || choice.message.refusal) return null;
        try { return JSON.parse(choice.message.content) as unknown; } catch { return null; }
      } catch (error) {
        throw safeFailure(error);
      }
    },
  };
}


const geminiApi = "https://generativelanguage.googleapis.com/v1beta/models/";
const embeddingUsage = z.object({ promptTokenCount: z.number().int().nonnegative().optional() });
const geminiEmbeddings = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()) })),
  usageMetadata: embeddingUsage.optional(),
});
const geminiGeneration = z.object({
  candidates: z.array(z.object({
    finishReason: z.string().optional(),
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })) }).optional(),
  })).optional(),
  usageMetadata: z.object({
    promptTokenCount: z.number().int().nonnegative(),
    candidatesTokenCount: z.number().int().nonnegative().optional(),
    thoughtsTokenCount: z.number().int().nonnegative().optional(),
  }).optional(),
});
const geminiError = z.object({ error: z.object({
  details: z.array(z.object({
    "@type": z.string().optional(), reason: z.string().optional(), retryDelay: z.string().optional(),
    violations: z.array(z.object({ quotaValue: z.union([z.number(), z.string()]).optional(),
      quotaId: z.string().optional(), quotaMetric: z.string().optional() })).optional(),
  })).optional(),
}).optional() });

function geminiAi(settings: Config): Ai {
  const key = settings.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is required when AI_PROVIDER=gemini.");
  const apiKey = key;

  async function call(model: string, method: "batchEmbedContents" | "generateContent", body: unknown,
    signal?: AbortSignal, timeoutMs = 30_000) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const attempt = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response: Response;
    let data: unknown;
    try {
      response = await fetch(geminiApi + encodeURIComponent(model) + ":" + method, {
        method: "POST", redirect: "error",
        headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: attempt,
      });
      data = await response.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) return undefined;
        throw error;
      });
      attempt.throwIfAborted();
    } catch {
      signal?.throwIfAborted();
      throw new ProviderError(true);
    }
    if (!response.ok) {
      const error = geminiError.safeParse(data);
      const details = (error.success ? error.data.error?.details : undefined) ?? [];
      const duration = details.find((detail) => detail["@type"] === "type.googleapis.com/google.rpc.RetryInfo")?.retryDelay;
      const wait = duration && /^\d{1,8}(?:\.\d{1,9})?s$/.test(duration) ? Math.ceil(Number(duration.slice(0, -1)) * 1000) : undefined;
      const violations = details.flatMap((detail) => detail.violations ?? []);
      const quota = response.status === 429 && (violations.some(({ quotaValue, quotaId, quotaMetric }) =>
        quotaValue === 0 || quotaValue === "0" || /per_?day/i.test((quotaId ?? "") + " " + (quotaMetric ?? ""))) ||
        (!violations.length && wait === undefined && !response.headers.has("Retry-After") && details.some((detail) => detail.reason === "QUOTA_EXCEEDED")));
      throw providerFailure(response.status, quota ? "insufficient_quota" : undefined, undefined, response.headers, wait);
    }
    return data;
  }

  return {
    async embed(texts, signal, purpose = "document") {
      const start = performance.now();
      const prefix = purpose === "query" ? "task: question answering | query: " : "title: none | text: ";
      // Leave headroom below the model’s 8,192-token input window, even for byte-level tokens.
      const inputs = texts.map((text) => prefix + text);
      if (inputs.some((text) => Buffer.byteLength(text) > 8000)) throw new ProviderError(false, "AI_INPUT_LIMIT");
      const requests = inputs.map((text) => ({
        model: "models/" + settings.EMBEDDING_MODEL,
        content: { parts: [{ text }] },
        outputDimensionality: settings.EMBEDDING_DIMENSIONS,
      }));
      const result = geminiEmbeddings.safeParse(await call(settings.EMBEDDING_MODEL, "batchEmbedContents", { requests }, signal));
      if (!result.success || result.data.embeddings.length !== texts.length || result.data.embeddings.some(({ values }) => !validVector(values))) {
        throw new ProviderError(false);
      }
      if (result.data.usageMetadata?.promptTokenCount !== undefined) recordUsage("embedding", result.data.usageMetadata.promptTokenCount, 0,
        Math.round(performance.now() - start), settings.TELEMETRY_ENABLED);
      return result.data.embeddings.map(({ values }) => values);
    },
    async structured(request) {
      const start = performance.now();
      const fallback = settings.GEMINI_FALLBACK_CHAT_MODEL;
      const model = request.retry && fallback ? fallback : settings.CHAT_MODEL;
      // Reserve time for the retry and the independent citation verifier.
      const timeoutMs = fallback ? (request.retry ? 20_000 : 15_000) : 30_000;
      const result = geminiGeneration.safeParse(await call(model, "generateContent", {
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(request.input) }] }],
        generationConfig: {
          responseMimeType: "application/json", responseJsonSchema: request.schema, maxOutputTokens: request.maxTokens,
          ...(model === "gemini-3.1-flash-lite" ? { thinkingConfig: { thinkingLevel: "MINIMAL" } } :
            model === "gemini-2.5-flash-lite" ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      }, request.signal, timeoutMs));
      if (!result.success) return null;
      const { candidates, usageMetadata: usage } = result.data;
      if (usage) recordUsage(request.name === "verify_evidence" ? "verification" : "generation",
        usage.promptTokenCount, (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
        Math.round(performance.now() - start), settings.TELEMETRY_ENABLED);
      const candidate = candidates?.[0];
      if (candidate?.finishReason !== "STOP") return null;
      const text = candidate.content?.parts.filter((part) => !part.thought).map((part) => part.text ?? "").join("");
      if (!text) return null;
      try { return JSON.parse(text) as unknown; } catch { return null; }
    },
  };
}

export function createAi(settings: Config): Ai {
  return settings.AI_PROVIDER === "gemini" ? geminiAi(settings) : openAi(settings);
}
