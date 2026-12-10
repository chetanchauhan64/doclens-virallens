import { setTimeout as delay } from "node:timers/promises";
import OpenAI from "openai";
import pgvector from "pgvector";
import type { Config } from "./config.js";

export class ProviderError extends Error {
  constructor(public retryable: boolean) { super("AI provider request failed"); }
}

export async function retryProvider<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof ProviderError) || !error.retryable) throw error;
    await delay(300 + Math.floor(Math.random() * 250), undefined, { signal });
    return request();
  }
}

export type StructuredRequest = {
  name: string;
  system: string;
  input: unknown;
  schema: Record<string, unknown>;
  maxTokens: number;
  signal?: AbortSignal;
};

export interface Ai {
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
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

function safeFailure(error: unknown) {
  if (error instanceof ProviderError) return error;
  const status = error instanceof OpenAI.APIError ? error.status : undefined;
  return new ProviderError(!status || [408, 409, 429].includes(status) || status >= 500);
}

export function openAi(settings: Config): Ai {
  if (!settings.OPENAI_API_KEY?.trim()) throw new Error("OPENAI_API_KEY is required to start the API and ingestion worker.");
  const client = new OpenAI({ apiKey: settings.OPENAI_API_KEY, timeout: 25000, maxRetries: 0, logLevel: "off" });
  return {
    async embed(texts, signal) {
      try {
        const result = await client.embeddings.create({
          model: settings.EMBEDDING_MODEL, dimensions: settings.EMBEDDING_DIMENSIONS, encoding_format: "float", input: texts,
        }, { signal });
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
      try {
        const result = await client.chat.completions.create({
          model: settings.CHAT_MODEL,
          store: false,
          max_completion_tokens: request.maxTokens,
          messages: [{ role: "system", content: request.system }, { role: "user", content: JSON.stringify(request.input) }],
          response_format: { type: "json_schema", json_schema: { name: request.name, strict: true, schema: request.schema } },
        }, { signal: request.signal });
        const choice = result.choices[0];
        if (choice?.finish_reason !== "stop" || !choice.message.content || choice.message.refusal) return null;
        try { return JSON.parse(choice.message.content) as unknown; } catch { return null; }
      } catch (error) {
        throw safeFailure(error);
      }
    },
  };
}
