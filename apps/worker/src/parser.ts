import { Worker } from "node:worker_threads";
import type { Config } from "@doclens/core/config";
import { ParseError, type Parsed } from "./chunk.js";

const parserTimeoutMs = 60_000;

export async function extract(bytes: Buffer, mime: string, settings: Config, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const input = Uint8Array.from(bytes);
  const worker = new Worker(new URL("./parser-thread.ts", import.meta.url), {
    workerData: { bytes: input, mime, maxPages: settings.MAX_PDF_PAGES, maxTokens: settings.MAX_EXTRACTED_TOKENS },
    transferList: [input.buffer],
    resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 24, stackSizeMb: 4 },
    // The parser imports only erasable TypeScript and JavaScript dependencies.
    // Node 24 can start it without a transpiler in each document thread.
    execArgv: [],
    env: {},
  });
  try {
    return await new Promise<Parsed>((resolve, reject) => {
      const timer = setTimeout(() => reject(new ParseError("PARSER_TIMEOUT")), parserTimeoutMs);
      const abort = () => reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      const clean = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      };
      worker.once("message", (result: { value?: Parsed; code?: string }) => {
        clean();
        if (result.value) resolve(result.value);
        else reject(new ParseError(result.code ?? "INDEXING_FAILED"));
      });
      worker.once("error", () => {
        clean();
        reject(new ParseError("INDEXING_FAILED"));
      });
      worker.once("exit", () => {
        clean();
        reject(new ParseError("INDEXING_FAILED"));
      });
    });
  } finally {
    await worker.terminate();
  }
}
