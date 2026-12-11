import { Tiktoken } from "js-tiktoken/lite";
import cl100kBase from "js-tiktoken/ranks/cl100k_base";

let encoding: Tiktoken | undefined;
export function countTokens(text: string) {
  encoding ??= new Tiktoken(cl100kBase);
  return encoding.encode(text, [], []).length;
}
export const normalize = (text: string) => text.replace(/[^\S\n]+/gu, " ").replace(/ *\n */g, "\n").trim();

export type TextSection = { rows: string[]; page?: number; start?: number; header?: string };
export type DraftChunk = { text: string; page: number | null; lineStart: number | null; lineEnd: number | null; tokens: number };
export type Parsed = { chunks: DraftChunk[]; pageCount: number | null; warnings: string[] };
export class ParseError extends Error {}

const target = 650;
const overlap = 96;

function splitRow(text: string): { text: string; tokens: number }[] {
  const tokens = countTokens(text);
  if (tokens <= target) return [{ text, tokens }];
  const characters = Array.from(text);
  const pieces: { text: string; tokens: number }[] = [];
  for (let index = 0; index < characters.length;) {
    let end = Math.min(index + target, characters.length);
    let part = characters.slice(index, end).join("");
    let tokens = countTokens(part);
    while (tokens > target) {
      end = index + Math.floor((end - index) / 2);
      part = characters.slice(index, end).join("");
      tokens = countTokens(part);
    }
    pieces.push({ text: part, tokens });
    index = end;
  }
  return pieces;
}

export function chunkSections(sections: TextSection[], maxTokens: number) {
  const chunks: DraftChunk[] = [];
  let extractedTokens = 0;
  let indexedTokens = 0;
  for (const section of sections) {
    const header = section.header ?? "";
    const headerTokens = countTokens(header);
    extractedTokens += headerTokens;
    let group: { text: string; line: number; tokens: number }[] = [];
    let groupTokens = headerTokens;
    const flush = () => {
      const first = group[0];
      const last = group.at(-1);
      if (!first || !last) return;
      const text = normalize([header, ...group.map((item) => item.text)].filter((value, index) => index > 0 || value).join("\n"));
      if (!text) return;
      const tokens = countTokens(text);
      indexedTokens += tokens;
      if (tokens > 1000 || indexedTokens > maxTokens * 2 || chunks.length >= 600) throw new ParseError("TEXT_LIMIT");
      chunks.push({ text, page: section.page ?? null, lineStart: section.start === undefined ? null : first.line,
        lineEnd: section.start === undefined ? null : last.line, tokens });
    };

    for (const [index, row] of section.rows.entries()) {
      const text = normalize(row);
      if (text.length > 100_000) throw new ParseError("TEXT_LIMIT");
      const parts = splitRow(text);
      for (const { text: part, tokens: partTokens } of parts) {
        const tokens = partTokens + 1;
        extractedTokens += tokens;
        if (extractedTokens > maxTokens) throw new ParseError("TEXT_LIMIT");
        if (group.length && (groupTokens + tokens > target || parts.length > 1)) {
          flush();
          const tail = section.start === undefined && !header ? group.at(-1) : undefined;
          group = tail && tail.tokens <= overlap && tail.tokens + tokens <= target ? [tail] : [];
          groupTokens = headerTokens + (group[0]?.tokens ?? 0);
        }
        if (group.length || part) {
          group.push({ text: part, line: (section.start ?? 1) + index, tokens });
          groupTokens += tokens;
        }
        if (parts.length > 1) {
          flush();
          group = [];
          groupTokens = headerTokens;
        }
      }
    }
    flush();
  }
  if (!chunks.length) throw new ParseError("NO_TEXT");
  return chunks;
}
