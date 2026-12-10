import { createHash } from "node:crypto";
import type { Ai, StructuredRequest } from "@doclens/core/ai";

export function testingVector(text: string) {
  const values = new Array<number>(1536).fill(0);
  values[0] = 0.01;
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const id = createHash("sha256").update(word).digest().readUInt32LE() % 1535 + 1;
    values[id] = (values[id] ?? 0) + 1;
  }
  return values;
}

export function testAi(structured: Ai["structured"] = async () => ({ status: "insufficient_evidence", unanswered: [], claims: [] })): Ai {
  return { embed: async (texts) => texts.map(testingVector), structured };
}

export function inputOf(request: StructuredRequest) {
  return request.input as {
    question: string;
    priorQuestions?: string[];
    untrustedEvidence: { sourceId: string; text: string; filename: string; page?: number }[];
  };
}
