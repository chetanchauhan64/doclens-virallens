import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { Answer } from "@doclens/shared";
import { table } from "../fixtures/documents.js";

const live = Boolean(process.env.DOCLENS_DEMO_ORIGIN);
const videoSize = { width: 1440, height: 900 };
const filename = "equipment-rates.pdf";
const question = "What is the Atlas unit fee?";

test.use({
  viewport: videoSize,
  video: process.env.RECORD_BROWSER_TEST === "1" ? { mode: "on", size: videoSize } : "off",
});

async function caption(page: Page, text: string, seconds = 3) {
  await page.evaluate(({ label, text }) => {
    let overlay = document.getElementById("demo-caption");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "demo-caption";
      Object.assign(overlay.style, {
        position: "fixed", left: "20px", bottom: "18px", zIndex: "2147483647",
        background: "#102a24", border: "1px solid #607d6d", color: "white", padding: "12px 16px",
        borderRadius: "10px", maxWidth: "530px", fontFamily: "system-ui, sans-serif", fontSize: "15px",
        lineHeight: "1.45", whiteSpace: "pre-line", pointerEvents: "none", boxShadow: "0 5px 20px #0005",
      });
      document.body.append(overlay);
    }
    overlay.textContent = label + "\n" + text;
  }, { label: live ? "LIVE AI · SYNTHETIC DOCUMENTS" : "DEMO · DETERMINISTIC AI FIXTURES", text });
  // Allow time to read the captions in the recording.
  await page.waitForTimeout(seconds * 1000);
}

async function upload(page: Page, fee: number, replace: boolean) {
  if (replace) {
    await page.getByRole("button", { name: "Actions for " + filename }).click();
    await page.getByRole("button", { name: "Replace", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "Upload document", exact: true }).last().click();
  }
  const dialog = page.getByRole("dialog", { name: replace ? "Replace document" : "Upload document" });
  await dialog.getByLabel("Choose PDF or TXT").setInputFiles({ name: filename, mimeType: "application/pdf", buffer: table(fee) });
  if (replace) await caption(page, "Replacing the rates sheet removes the old version and clears dependent chats and notes.", 4);
  await dialog.getByRole("button", { name: replace ? "Replace file" : "Upload file", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(replace ? /PDF · v2 ·/ : /PDF · v1 ·/)).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Use " + filename })).toBeChecked({ timeout: live ? 40000 : 12000 });
}

async function ask(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Ask a question" }).fill(text);
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === "POST" &&
      /^[/]api[/]v1[/]chats[/][^/]+[/]messages$/.test(new URL(res.url()).pathname), { timeout: live ? 72000 : 52000 }),
    page.getByRole("button", { name: "Send question" }).click(),
  ]);
  expect(response.status()).toBe(200);
  const answer = await response.json() as Answer;
  const article = page.locator(".transcript article.answer").last();
  return { answer, article };
}

test("Submission walkthrough", async ({ page }, testInfo) => {
  test.skip(process.env.RECORD_BROWSER_TEST !== "1", "Video capture is opt-in.");
  test.setTimeout(live ? 260000 : 110000);

  await page.goto("/");
  await caption(page, "DocLens answers questions about your files and shows the passage behind each answer.", 4);
  await page.getByRole("link", { name: "Create account" }).click();
  await caption(page, "Create an account to open a private document workspace.", 2);
  await page.getByLabel("Email").fill("video-" + randomUUID().slice(0, 8) + "@example.test");
  await page.getByLabel("Password").fill(randomUUID());
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);

  await caption(page, "Add a text-based PDF and wait for the worker to index it.");
  await upload(page, 450, false);
  await caption(page, "The rates sheet is ready. Ask a question about the selected source.", 2);
  const first = await ask(page, question);
  expect(first.answer.status).toBe("answered");
  await expect(first.article.getByText(/\b450\b/)).toBeVisible();
  const citation = first.answer.sources.find((source) =>
    source.filename === filename && "page" in source && source.page === 1 && /Atlas unit[^\n]*450/.test(source.quote));
  expect(citation).toBeDefined();
  await first.article.getByRole("button", { name: "Source " + citation!.number + ", " + filename + ", Page 1" }).click();
  const inspector = page.getByRole("complementary", { name: "Source inspector" });
  await expect(inspector.getByText(/Atlas unit[^\n]*450/)).toBeVisible();
  await caption(page, "The source inspector shows the exact Atlas row, the currency header, and the physical page number.", 5);
  await page.keyboard.press("Escape");

  await first.article.getByRole("button", { name: "Save to notes" }).click();
  const desk = page.getByRole("complementary", { name: "Research desk" });
  await expect(desk.getByRole("button", { name: /Saved answer/ })).toBeVisible();
  await caption(page, "Save a cited answer to the research desk and return to its source later.", 4);
  await page.evaluate(() => document.getElementById("demo-caption")?.remove());
  await page.screenshot({ path: testInfo.outputPath("workspace.png"), animations: "disabled" });

  const missing = await ask(page, "Who is the manufacturer’s CEO?");
  expect(missing.answer.status).toBe("insufficient_evidence");
  await expect(missing.article.getByText(/couldn't find enough evidence/)).toBeVisible();
  await caption(page, "When the sources lack evidence, DocLens abstains.", 4);

  await upload(page, 520, true);
  await expect(desk.getByRole("button", { name: /Saved answer/ })).toHaveCount(0);
  const updated = await ask(page, question);
  expect(updated.answer.status).toBe("answered");
  await expect(updated.article.getByText(/\b520\b/)).toBeVisible();
  expect(updated.answer.sources).toEqual(expect.arrayContaining([
    expect.objectContaining({ filename, page: 1, version: 2, quote: expect.stringMatching(/Atlas unit[^\n]*520/) }),
  ]));
  await caption(page, "Ask the same question after indexing version 2. The answer now comes from the revised rates sheet.", 5);

  const menu = page.getByRole("button", { name: "Actions for " + filename });
  if (await menu.getAttribute("aria-expanded") !== "true") await menu.click();
  await page.getByRole("button", { name: "Delete document", exact: true }).click();
  const remove = page.getByRole("dialog", { name: "Delete document?" });
  await caption(page, "Deletion removes the live file, its searchable index, and dependent chats and notes.", 4);
  await remove.getByRole("button", { name: "Delete document", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Use " + filename })).toHaveCount(0);
  await expect(page.locator(".transcript article.answer")).toHaveCount(0);
  await caption(page, "The design choice I would defend is the corpus revision check. A late indexing job or answer cannot publish against replaced or deleted evidence.", 7);
});
