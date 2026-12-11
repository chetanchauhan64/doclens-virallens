import { describe, expect, it } from "vitest";
import { configSchema } from "@doclens/core/config";
import { chunkSections } from "../apps/worker/src/chunk.js";
import { extract } from "../apps/worker/src/parser.js";
import { fixtures, longPdf, pdf, table } from "./fixtures/documents.js";

const settings = configSchema.parse({ DATABASE_URL: "postgresql://example.test/doclens_test" });

describe("document parsing", () => {
  it("I02: reaches the late fact of a 100-page PDF with the physical page index", async () => {
    const bytes = longPdf();
    const started = performance.now();
    const result = await extract(bytes, "application/pdf", settings);
    expect(result.pageCount).toBe(100);
    expect(result.chunks).toHaveLength(100);
    expect(result.chunks.find(({ text }) => text.includes("GLACIER-482"))?.page).toBe(97);
    console.info(JSON.stringify({ fixture: "long-archive", bytes: bytes.length, pages: result.pageCount,
      indexedTokens: result.chunks.reduce((sum, chunk) => sum + chunk.tokens, 0), parseMs: Math.round(performance.now() - started) }));
  });

  it("I03: retains table headers, units and aligned numeric rows", async () => {
    const result = await extract(table(), "application/pdf", settings);
    expect(result.chunks).toContainEqual(expect.objectContaining({
      page: 1, text: "Item | Mass (kg) | Fee (USD)\nAtlas unit | 18 | 450\nBeacon unit | 9 | 220\nComet unit | 27 | 780",
    }));
  });

  it("groups fragmented text on the same page and preserves its visible row order", async () => {
    const bytes = pdf([[{ text: "Project overview", y: 760 }, { text: "Status", y: 726 },
      { text: "Green", x: 312, y: 726 }, { text: "Review begins Monday.", y: 698 }],
    [{ text: "Appendix starts here." }]]);
    const result = await extract(bytes, "application/pdf", settings);
    expect(result.chunks.map(({ page, text }) => ({ page, text }))).toEqual([
      { page: 1, text: "Project overview\nStatus | Green\nReview begins Monday." },
      { page: 2, text: "Appendix starts here." },
    ]);
  });

  it("I04: fails corrupt and blank PDFs, reports skipped pages and rejects text above limits", async () => {
    await expect(extract(fixtures["corrupt.pdf"]!(), "application/pdf", settings)).rejects.toThrow("PDF_CORRUPT");
    await expect(extract(fixtures["blank.pdf"]!(), "application/pdf", settings)).rejects.toThrow("NO_TEXT");
    await expect(extract(fixtures["scan-only.pdf"]!(), "application/pdf", settings)).rejects.toThrow("NO_TEXT");
    await expect(extract(fixtures["locked.pdf"]!(), "application/pdf", settings)).rejects.toThrow("PDF_ENCRYPTED");
    const partial = await extract(fixtures["partial.pdf"]!(), "application/pdf", settings);
    expect(partial.warnings).toContain("No searchable text on pages 1.");
    expect(partial.chunks[0]?.page).toBe(2);
    await expect(extract(longPdf(), "application/pdf", { ...settings, MAX_PDF_PAGES: 10 })).rejects.toThrow("PDF_TOO_MANY_PAGES");
    await expect(extract(Buffer.from("multiple words"), "text/plain", { ...settings, MAX_EXTRACTED_TOKENS: 1 })).rejects.toThrow("TEXT_LIMIT");
    const text = await extract(Buffer.from("\n\nOriginal line three.\n"), "text/plain", settings);
    expect(text.chunks[0]).toMatchObject({ lineStart: 3, lineEnd: 4 });
  }, 18000);

  it("keeps physical TXT locators when a single line exceeds the chunk limit", () => {
    const text = "quoted value ".repeat(900);
    const chunks = chunkSections([{ start: 17, rows: [text, "A separate line."] }], 50000);
    const oldLine = chunks.filter((chunk) => chunk.lineStart === 17);
    expect(oldLine.length).toBeGreaterThan(1);
    expect(oldLine.every((chunk) => chunk.lineEnd === 17 && !chunk.text.includes("\n"))).toBe(true);
    expect(chunks.at(-1)).toMatchObject({ lineStart: 18, lineEnd: 18, text: "A separate line." });
  });
});
