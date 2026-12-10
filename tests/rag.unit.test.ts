import { expect, it } from "vitest";
import { validateAnswer } from "../apps/api/src/services/grounding.js";
import { locator, type Evidence } from "../apps/api/src/services/retrieval.js";

const evidence: Evidence = {
  id: "chunk", document_id: "doc", filename: "agreement.txt", version: 2, sourceId: "S1",
  text: "Conditions\nThe notice period is 30 days.\nReport issues by email.", page_number: null,
  line_start: 5, line_end: 7, token_count: 16,
};

const answer = (text: string, sourceId: string, quote: string) => ({
  status: "answered", unanswered: [], claims: [{ text, citations: [{ sourceId, quote }] }],
});

it("R04: validates exact passages, rejects fabricated IDs, numbers, offsets and instructions", () => {
  const valid = validateAnswer(answer("The notice period is 30 days.", "S1", "The notice   period is 30 days."), [evidence]);
  expect(valid?.answer.claims[0]?.citations).toEqual([1]);
  const ref = valid?.answer.refs[0];
  expect(ref && evidence.text.slice(ref.start, ref.end)).toBe("The notice period is 30 days.");
  expect(ref && locator(evidence, ref.start, ref.end)).toEqual({ lineStart: 6, lineEnd: 6 });
  expect(validateAnswer(answer("The notice period is 30 days.", "S2", "The notice period is 30 days."), [evidence])).toBeNull();
  expect(validateAnswer(answer("The notice period is 30 days.", "S1", "The notice period is 30 business days."), [evidence])).toBeNull();
  expect(validateAnswer(answer("The notice period is 130 days.", "S1", "The notice period is 30 days."), [evidence])).toBeNull();
  expect(validateAnswer(answer("The notice period is 3 days.", "S1", "The notice period is 30 days."), [evidence])).toBeNull();
  expect(validateAnswer("invalid JSON", [evidence])).toBeNull();
});

it("quotes only the question when identifying the missing part of a partial answer", () => {
  const raw = {
    ...answer("The notice period is 30 days.", "S1", "The notice period is 30 days."),
    status: "partial", unanswered: ["what is the renewal fee"],
  };
  const question = "How long is the notice period and what is the renewal fee?";
  expect(validateAnswer(raw, [evidence], question)?.answer.explanation).toBe("Missing evidence for “what is the renewal fee”.");
  expect(validateAnswer({ ...raw, unanswered: ["The renewal fee is $500"] }, [evidence], question)).toBeNull();
  expect(validateAnswer({ ...raw, unanswered: [] }, [evidence], question)).toBeNull();
});
