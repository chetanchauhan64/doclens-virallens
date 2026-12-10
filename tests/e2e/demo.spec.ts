import { expect, test, type Page } from "@playwright/test";
import { policy, table } from "../fixtures/documents.js";

test.use({
  viewport: { width: 1440, height: 900 },
  video: process.env.RECORD_BROWSER_TEST === "1" ? { mode: "on", size: { width: 1440, height: 900 } } : "off",
});

async function caption(page: Page, text: string, seconds = 3) {
  await page.evaluate((value) => {
    let overlay = document.getElementById("demo-caption");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "demo-caption";
      Object.assign(overlay.style, {
        position: "fixed", left: "18px", bottom: "15px", zIndex: "2147483647",
        background: "#132546", border: "1px solid #647dab", color: "white", padding: "11px 15px",
        borderRadius: "10px", maxWidth: "510px", fontFamily: "system-ui, sans-serif", fontSize: "15px",
        pointerEvents: "none", boxShadow: "0 5px 20px #0005",
      });
      document.body.append(overlay);
    }
    overlay.textContent = "DEMO · DETERMINISTIC AI FIXTURES\n" + value;
    overlay.style.whiteSpace = "pre-line";
  }, text);
  // The pause is for video readability.
  await page.waitForTimeout(seconds * 1000);
}

async function upload(page: Page, name: string, bytes: Buffer) {
  await page.getByRole("button", { name: "Upload document", exact: true }).last().click();
  const dialog = page.getByRole("dialog", { name: "Upload document" });
  await dialog.getByLabel("Choose PDF or TXT").setInputFiles({ name, mimeType: "application/pdf", buffer: bytes });
  await dialog.getByRole("button", { name: "Upload file", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Use " + name })).toBeChecked();
}

async function ask(page: Page, question: string) {
  await page.getByRole("textbox", { name: "Ask a question" }).fill(question);
  await page.getByRole("button", { name: "Send question" }).click();
}

test("Submission walkthrough", async ({ page }, testInfo) => {
  test.skip(process.env.RECORD_BROWSER_TEST !== "1", "Video capture is opt-in.");
  test.setTimeout(110000);
  await page.goto("/");
  await caption(page, "DocLens lets you verify answers against private documents. This walkthrough uses the same app with deterministic fixture responses.");
  await page.getByRole("link", { name: "Create account" }).click();
  await page.getByLabel("Email").fill("video-fixture@example.test");
  await page.getByLabel("Password").fill("disposable demo passphrase");
  await caption(page, "Create a private workspace with an email address and password.", 2);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await upload(page, "equipment-rates.pdf", table());
  await caption(page, "The worker extracts PDF text and table rows. A file becomes searchable after indexing completes.");
  await ask(page, "What is the Atlas unit fee?");
  await expect(page.getByText("The Atlas unit fee is 450 USD.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Source 1, equipment-rates.pdf, Page 1" }).click();
  await caption(page, "Open the citation to verify the value against the table header, the Atlas row, and the physical page number.", 5);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Save to notes" }).click();
  const desk = page.getByRole("complementary", { name: "Research desk" });
  await expect(desk.getByRole("button", { name: /Saved answer/ })).toBeVisible();
  await desk.getByRole("button", { name: "Add note" }).click();
  const note = page.getByRole("dialog", { name: "Add note" });
  await note.getByLabel("Title").fill("Rental follow-up");
  await note.getByRole("textbox", { name: "Note", exact: true }).fill("Check whether the monthly quote includes delivery.");
  await note.getByRole("button", { name: "Save note" }).click();
  await expect(desk.getByRole("button", { name: /Rental follow-up/ })).toBeVisible();
  await page.evaluate(() => document.getElementById("demo-caption")?.remove());
  await page.screenshot({ path: testInfo.outputPath("workspace.png"), animations: "disabled" });
  await caption(page, "The research desk keeps private notes and links back to saved, cited answers.");
  await ask(page, "What color is the moon?");
  await expect(page.getByText("I couldn't find enough evidence in your selected documents to answer that reliably.")).toBeVisible();
  await caption(page, "When the selected documents do not support the question, DocLens abstains.");
  await upload(page, "agreement.pdf", policy(30));
  await ask(page, "What is the notice period?");
  await expect(page.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
  await caption(page, "Version 1 of the synthetic agreement says 30 days.");
  await page.getByRole("button", { name: "Actions for agreement.pdf" }).click();
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Replace document" });
  await dialog.getByLabel("Choose PDF or TXT").setInputFiles({ name: "agreement.pdf", mimeType: "application/pdf", buffer: policy(45) });
  await caption(page, "Accepting a replacement removes the old version and clears the workspace chats and notes.", 3);
  await dialog.getByRole("button", { name: "Replace file", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/PDF · v2 ·/)).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Use agreement.pdf" })).toBeChecked();
  await ask(page, "What is the notice period?");
  await expect(page.getByText("The notice period is 45 days.", { exact: true })).toBeVisible();
  await caption(page, "Only version 2 is searchable. The new citation supports a 45-day notice period.");
  const menu = page.getByRole("button", { name: "Actions for agreement.pdf" });
  if (await menu.getAttribute("aria-expanded") !== "true") await menu.click();
  await page.getByRole("button", { name: "Delete document", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete document?" }).getByRole("button", { name: "Delete document", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Use agreement.pdf" })).toHaveCount(0);
  await caption(page, "Delete removes the original bytes, index, jobs, chat history, and notes from the live database.");
  await caption(page, "The decision I would defend is the corpus revision boundary. Retrieval starts with the owner and current versions, and publication checks them again.", 6);
  await caption(page, "Clearing chats costs conversation history. It keeps old evidence out of future answers, even when a worker or a model request finishes late.", 7);
});
