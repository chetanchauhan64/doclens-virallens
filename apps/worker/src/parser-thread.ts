import { createRequire } from "node:module";
import { dirname, resolve, sep } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import { chunkSections, normalize, ParseError, type Parsed, type TextSection } from "./chunk.ts";

type Item = { str: string; transform: number[]; width: number; height: number };
type Piece = { text: string; x: number; y: number; end: number; height: number };
type Row = { y: number; cells: Piece[] };
type Input = { bytes: Uint8Array; mime: string; maxPages: number; maxTokens: number };

function makeRows(items: Item[]) {
  const pieces: Piece[] = [];
  for (const item of items) {
    const [a, b, , , x, y] = item.transform;
    const text = normalize(item.str.replaceAll("\0", ""));
    if (!text || x === undefined || y === undefined) continue;
    if (!Number.isFinite(x + y + item.width + item.height)) continue;
    pieces.push({ text, x, y, end: x + Math.abs(item.width), height: Math.max(1, Math.abs(item.height), Math.abs(a ?? 0), Math.abs(b ?? 0)) });
  }
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Row[] = [];
  for (const piece of pieces) {
    const last = rows.at(-1);
    if (last && Math.abs(last.y - piece.y) < Math.max(2, piece.height * 0.27)) last.cells.push(piece);
    else rows.push({ y: piece.y, cells: [piece] });
  }
  return rows.map(({ cells }) => {
    const merged: Piece[] = [];
    for (const cell of cells.sort((a, b) => a.x - b.x)) {
      const left = merged.at(-1);
      if (left && cell.x - left.end < Math.max(10, cell.height * 1.15)) {
        left.text += (cell.x - left.end > 1 ? " " : "") + cell.text;
        left.end = Math.max(left.end, cell.end);
      } else merged.push({ ...cell });
    }
    return merged;
  });
}

function sectionsForPage(items: Item[], page: number) {
  const sections: TextSection[] = [];
  let plain: string[] = [];
  let uncertain = false;
  const emitPlain = () => {
    if (plain.length) sections.push({ page, rows: plain });
    plain = [];
  };
  const rows = makeRows(items);
  for (let i = 0; i < rows.length;) {
    const row = rows[i]!;
    if (row.length <= 1) {
      if (row[0]) plain.push(row[0].text);
      i++;
      continue;
    }
    const band = [row];
    for (let j = i + 1; j < rows.length; j++) {
      const next = rows[j]!;
      if (next.length !== row.length || !next.every((cell, k) => Math.abs(cell.x - (row[k]?.x ?? 0)) < 15)) break;
      band.push(next);
    }
    const hasNumericCells = band.slice(1).some((line) => line.slice(1).some((cell) => /\d/.test(cell.text)));
    const join = (line: Piece[]) => line.map((cell) => cell.text).join(" | ");
    if (band.length > 1 && hasNumericCells && !row.slice(1).some((cell) => /^\p{Sc}?\s*\d/u.test(cell.text))) {
      emitPlain();
      sections.push({ page, header: join(row), rows: band.slice(1).map(join) });
    } else if (band.length > 1 && !hasNumericCells) {
      emitPlain();
      uncertain = true;
      for (let column = 0; column < row.length; column++) {
        sections.push({ page, rows: band.map((line) => line[column]!.text) });
      }
    } else {
      uncertain = true;
      plain.push(...band.map(join));
    }
    i += band.length;
  }
  emitPlain();
  return { sections, uncertain };
}

async function parse(input: Input): Promise<Parsed> {
  if (input.mime === "text/plain") {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(input.bytes);
    if (text.length > 4_000_000) throw new ParseError("TEXT_LIMIT");
    return { chunks: chunkSections([{ start: 1, rows: text.split(/\r\n|\r|\n/) }], input.maxTokens), pageCount: null, warnings: [] };
  }
  const require = createRequire(import.meta.url);
  const packageRoot = dirname(require.resolve("pdfjs-dist/package.json"));
  const assets = (name: string) => resolve(packageRoot, name) + sep;
  const task = getDocument({
    data: input.bytes, verbosity: VerbosityLevel.ERRORS, stopAtErrors: true,
    enableXfa: false, useWorkerFetch: false, useWasm: false,
    cMapUrl: assets("cmaps"), cMapPacked: true, standardFontDataUrl: assets("standard_fonts"),
  });
  const sections: TextSection[] = [];
  const blank: number[] = [];
  const uncertain: number[] = [];
  let characters = 0;
  try {
    const pdf = await task.promise;
    if (pdf.numPages > input.maxPages) throw new ParseError("PDF_TOO_MANY_PAGES");
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const reader = page.streamTextContent().getReader();
      const items: Item[] = [];
      try {
        while (true) {
          const result = await reader.read();
          if (result.done) break;
          for (const item of result.value.items) {
            if (!("str" in item)) continue;
            characters += item.str.length + 1;
            if (characters > 2_000_000 || items.length >= 20_000) throw new ParseError("TEXT_LIMIT");
            items.push(item);
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        page.cleanup();
      }
      const processed = sectionsForPage(items, number);
      if (!processed.sections.length) blank.push(number);
      if (processed.uncertain || items.some((item) => Math.abs(item.transform[1] ?? 0) > Math.abs(item.transform[0] ?? 0))) uncertain.push(number);
      sections.push(...processed.sections);
    }
    const warnings = [];
    if (blank.length) warnings.push("No searchable text on pages " + blank.join(", ") + ".");
    if (uncertain.length) warnings.push("Check reading order or table alignment on pages " + uncertain.join(", ") + ".");
    return { chunks: chunkSections(sections, input.maxTokens), pageCount: pdf.numPages, warnings };
  } catch (error) {
    if (error instanceof ParseError) throw error;
    throw new ParseError(error instanceof Error && error.name === "PasswordException" ? "PDF_ENCRYPTED" : "PDF_CORRUPT");
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

void parse(workerData as Input).then(
  (value) => parentPort?.postMessage({ value }),
  (error: unknown) => parentPort?.postMessage({ code: error instanceof ParseError ? error.message : "INDEXING_FAILED" }),
);
