import { expect, test, type Page } from "@playwright/test";
import { policy, table } from "../fixtures/documents.js";

async function signup(page: Page, email: string) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a disposable testing password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/app$/);
}

async function upload(page: Page, name: string, file: Buffer, type = "application/pdf") {
  const starter = page.getByRole("button", { name: "Upload a document", exact: true });
  const openLibrary = page.getByRole("button", { name: "Open library" });
  if (await starter.isVisible()) await starter.click();
  else if (await openLibrary.isVisible()) {
    await openLibrary.click();
    await page.getByRole("dialog", { name: "Workspace library" }).getByRole("button", { name: "Upload document", exact: true }).last().click();
  } else await page.getByRole("button", { name: "Upload document", exact: true }).last().click();
  const dialog = page.getByRole("dialog", { name: "Upload document" });
  await dialog.getByLabel("Choose PDF or TXT").setInputFiles({ name, mimeType: type, buffer: file });
  await dialog.getByRole("button", { name: "Upload file" }).click();
  await expect(dialog).toBeHidden();
}

async function ask(page: Page, question: string) {
  await page.getByRole("textbox", { name: "Ask a question" }).fill(question);
  await page.getByRole("button", { name: "Send question" }).click();
}

test("auth forms keep credentials out of URLs without JavaScript", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    for (const path of ["/signup", "/login"]) {
      await page.goto(path);
      await page.getByLabel("Email").fill("unhydrated@example.test");
      await page.getByLabel("Password").fill("a disposable testing password");
      const [submission] = await Promise.all([
        page.waitForRequest((request) => request.isNavigationRequest() && new URL(request.url()).pathname === path),
        page.getByRole("button", { name: path === "/signup" ? "Create account" : "Sign in", exact: true }).click(),
      ]);
      expect(submission.method()).toBe("POST");
      expect(new URL(submission.url()).search).toBe("");
    }
  } finally {
    await context.close();
  }
});

test("sign-in starts the backend before submitting credentials", async ({ page, request, baseURL }) => {
  const email = "warmup@example.test";
  const password = "a disposable testing password";
  expect((await request.post("/api/v1/auth/signup", { headers: { Origin: baseURL! }, data: { email, password } })).status()).toBe(201);
  let releaseBackend!: () => void;
  const ready = new Promise<void>((resolve) => { releaseBackend = resolve; });
  await page.route("**/api/health/ready", async (route) => {
    await ready;
    await route.continue();
  });
  let submissions = 0;
  page.on("request", (outgoing) => {
    if (new URL(outgoing.url()).pathname === "/api/v1/auth/login") submissions++;
  });
  try {
    await Promise.all([page.waitForRequest("**/api/health/ready"), page.goto("/login")]);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("button", { name: "Connecting…" })).toBeDisabled();
    expect(submissions).toBe(0);
    releaseBackend();
    await expect(page).toHaveURL(/\/app$/);
    expect(submissions).toBe(1);
  } finally {
    releaseBackend();
  }
});

test("clears the sent draft immediately and refreshes the open conversation", async ({ page, baseURL }) => {
  await signup(page, "chat-refresh@example.test");
  await upload(page, "notice.pdf", policy(30));
  await expect(page.getByRole("checkbox", { name: "Use notice.pdf" })).toBeChecked();
  const composer = page.getByRole("textbox", { name: "Ask a question" });
  const transcript = page.getByLabel("Messages");
  const question = "What is the notice period?";
  const nextDraft = "Where should I send the notice?";
  let releaseAnswer!: () => void;
  const answerReady = new Promise<void>((resolve) => { releaseAnswer = resolve; });
  await page.route("**/api/v1/chats/*/messages", async (route) => {
    await answerReady;
    await route.continue();
  });
  try {
    await ask(page, question);
    await expect(composer).toHaveValue("");
    await expect(transcript.getByText(question, { exact: true })).toHaveCount(1);
    await composer.fill(nextDraft);
    releaseAnswer();
    await expect(transcript.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
    await expect(transcript.getByText(question, { exact: true })).toHaveCount(1);
    await expect(composer).toHaveValue(nextDraft);

    const chatUrl = page.url();
    const chatId = new URL(chatUrl).searchParams.get("chat");
    const chatPath = `/api/v1/chats/${chatId}`;
    const history = await page.request.get(chatPath);
    const { corpusRevision } = await history.json();
    const secondQuestion = "Could you confirm the notice period?";
    expect((await page.request.post(`${chatPath}/messages`, {
      data: { question: secondQuestion, corpusRevision }, headers: { Origin: baseURL! },
    })).status()).toBe(200);
    await expect(transcript.getByText(secondQuestion, { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Refresh workspace" }).click();
    await expect(transcript.getByText(secondQuestion, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(chatUrl);
    await expect(composer).toHaveValue(nextDraft);

    await page.route("**/api/v1/chats/*/messages", (route) => route.fulfill({
      status: 503, json: { error: { code: "AI_UNAVAILABLE", message: "The AI provider could not complete the request." } },
    }), { times: 1 });
    await page.getByRole("button", { name: "Send question" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("The AI provider could not complete the request.");
    await expect(composer).toHaveValue(nextDraft);
    await expect(transcript.getByText(nextDraft, { exact: true })).toHaveCount(0);
  } finally {
    releaseAnswer();
  }
});

test("E01/D04: signup, check citations, replace and delete across tabs", async ({ page, context, browser }) => {
  await signup(page, "browser-owner@example.test");
  await upload(page, "agreement.pdf", policy(30));
  await expect(page.getByRole("checkbox", { name: "Use agreement.pdf" })).toBeChecked();
  await ask(page, "What is the notice period?");
  await expect(page.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
  const pageUrl = page.url();
  const cited = page.getByRole("button", { name: "Source 1, agreement.pdf, Page 2" });
  await cited.click();
  const sidebar = page.getByRole("complementary", { name: "Source inspector" });
  await expect(sidebar.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
  await sidebar.getByRole("button", { name: "Show retrieved context" }).click();
  await expect(sidebar.getByText("Send notices to the contract administrator.", { exact: false })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sidebar).toBeHidden();
  await expect(cited).toBeFocused();

  const other = await context.newPage();
  await other.goto(pageUrl);
  await expect(other.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();

  const stranger = await browser.newContext();
  const foreign = await stranger.newPage();
  await signup(foreign, "browser-stranger@example.test");
  await foreign.goto(pageUrl);
  await expect(foreign.getByText("This chat is unavailable.")).toBeVisible();
  await expect(foreign.getByText("The notice period is 30 days.", { exact: true })).toHaveCount(0);
  await stranger.close();

  await page.getByRole("button", { name: "Actions for agreement.pdf" }).click();
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  const replacement = page.getByRole("dialog", { name: "Replace document" });
  await replacement.getByLabel("Choose PDF or TXT").setInputFiles({ name: "agreement.pdf", mimeType: "application/pdf", buffer: policy(45) });
  await replacement.getByRole("button", { name: "Replace file" }).click();
  await expect(replacement).toBeHidden();
  await expect(page.getByText(/PDF · v2 ·/)).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Use agreement.pdf" })).toBeChecked();
  await expect(other.getByText("The notice period is 30 days.", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/PDF · v2 ·/)).toBeVisible();
  await ask(page, "What is the notice period?");
  await expect(page.getByText("The notice period is 45 days.", { exact: true })).toBeVisible();
  await ask(page, "What color is the moon?");
  await expect(page.getByText("I couldn't find enough evidence in your selected documents to answer that reliably.")).toBeVisible();
  await other.goto(page.url());
  await expect(other.getByText("The notice period is 45 days.", { exact: true })).toBeVisible();
  const actions = page.getByRole("button", { name: "Actions for agreement.pdf" });
  if (await actions.getAttribute("aria-expanded") !== "true") await actions.click();
  await page.getByRole("button", { name: "Delete document", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete document?" }).getByRole("button", { name: "Delete document", exact: true }).click();
  await expect(other.getByText("The notice period is 45 days.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Use agreement.pdf" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Your library is empty")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);
});

test("E02/S04: mobile drawers, keyboard focus, no horizontal overflow and escaped model output", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signup(page, "browser-mobile@example.test");
  await upload(page, "rates.pdf", table());
  await page.getByRole("button", { name: "Open library" }).click();
  const drawer = page.getByRole("dialog", { name: "Workspace library" });
  await expect(drawer.getByRole("checkbox", { name: "Use rates.pdf" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await ask(page, "What is the Atlas unit fee?");
  await expect(page.getByText("The Atlas unit fee is 450 USD.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Source 1, rates.pdf, Page 1" }).click();
  const source = page.getByRole("dialog", { name: "Source 1" });
  await expect(source.getByText("Item | Mass (kg) | Fee (USD)", { exact: false })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.keyboard.press("Escape");
  await expect(source).toBeHidden();
  await upload(page, "markup.txt", Buffer.from("The markup sample is <b>ember</b>."), "text/plain");
  await page.getByRole("button", { name: "Open library" }).click();
  await expect(drawer.getByRole("checkbox", { name: "Use markup.txt" })).toBeChecked();
  await page.keyboard.press("Escape");
  await ask(page, "What is the markup sample?");
  await expect(page.getByText("The markup sample is <b>ember</b>.", { exact: true })).toBeVisible();
  await expect(page.locator(".answer b")).toHaveCount(0);
});

test("research desk keeps editable notes and saved answers until the corpus changes", async ({ page }) => {
  await signup(page, "browser-desk@example.test");
  await upload(page, "desk-policy.pdf", policy(30));
  await expect(page.getByRole("checkbox", { name: "Use desk-policy.pdf" })).toBeChecked();
  const desk = page.getByRole("complementary", { name: "Research desk" });
  await desk.getByRole("button", { name: "Add note" }).click();
  const noteDialog = page.getByRole("dialog", { name: "Add note" });
  await noteDialog.getByLabel("Title").fill("Follow-up plan");
  await noteDialog.getByRole("textbox", { name: "Note", exact: true }).fill("Review the internal procedures.");
  await noteDialog.getByRole("button", { name: "Save note" }).click();
  await expect(desk.getByRole("button", { name: /Follow-up plan/ })).toBeVisible();
  await page.reload();
  await desk.getByRole("button", { name: /Follow-up plan/ }).click();
  const editDialog = page.getByRole("dialog", { name: "Edit note" });
  await editDialog.getByLabel("Title").fill("Reviewed plan");
  await editDialog.getByRole("button", { name: "Save note" }).click();
  await expect(desk.getByRole("button", { name: /Reviewed plan/ })).toBeVisible();

  await ask(page, "What is the notice period?");
  const transcript = page.getByLabel("Messages");
  await expect(transcript.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
  await transcript.getByRole("button", { name: "Save to notes" }).click();
  await expect(desk.getByRole("button", { name: /Saved answer/ })).toBeVisible();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await desk.getByRole("button", { name: /Saved answer/ }).click();
  await expect(transcript.getByText("The notice period is 30 days.", { exact: true })).toBeVisible();
  await desk.getByRole("button", { name: /Briefing/ }).click();
  await expect(transcript.getByText("Summarize the key points in the selected documents and cite the supporting passages.")).toBeVisible();
  await expect(transcript.getByText("The notice period is 30 days.", { exact: true })).toHaveCount(2);

  await page.getByRole("button", { name: "Actions for desk-policy.pdf" }).click();
  await page.getByRole("button", { name: "Delete document", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete document?" }).getByRole("button", { name: "Delete document", exact: true }).click();
  await expect(desk.getByRole("button", { name: /Reviewed plan|Saved answer/ })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open research desk" }).click();
  const mobileDesk = page.getByRole("dialog", { name: "Research desk" });
  await expect(mobileDesk.getByRole("button", { name: /Briefing/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(mobileDesk).toBeHidden();
});

test("same-origin web server strips browser-supplied IP headers before throttling", async ({ request }) => {
  const statuses = [];
  for (let i = 1; i <= 32; i++) {
    const response = await request.post("/api/v1/auth/login", {
      data: {}, headers: {
        Origin: "http://127.0.0.1:3100",
        "X-DocLens-Client-IP": "192.0.2." + i, "X-Forwarded-For": "198.51.100." + i, "X-Real-IP": "203.0.113." + i,
      },
    });
    statuses.push(response.status());
  }
  expect(statuses[0]).toBe(422);
  expect(statuses[31]).toBe(429);
});
