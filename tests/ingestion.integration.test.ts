import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../apps/api/src/app.js";
import { claim, processJob } from "../apps/worker/src/jobs.js";
import { ProviderError } from "@doclens/core/ai";
import { freshTestDatabase } from "./test-db.js";
import { testAi } from "./fixtures/fake-ai.js";
import { pdf, policy } from "./fixtures/documents.js";

const origin = "http://localhost:3000";
let env: Awaited<ReturnType<typeof freshTestDatabase>>;
let app: ReturnType<typeof createApp>;
const password = "safe fixture password";

beforeAll(async () => {
  env = await freshTestDatabase();
  app = createApp(env.db, env.settings);
});
afterAll(async () => { await env?.db.end(); });

async function account(name: string) {
  const result = await request(app).post("/api/v1/auth/signup").set("Origin", origin).send({ email: name + "@example.test", password }).expect(201);
  return { cookie: (result.get("Set-Cookie") as unknown as string[])[0]!, id: result.body.id as string };
}

function upload(cookie: string, buffer: Buffer, name: string, contentType: string) {
  return request(app).post("/api/v1/documents").set("Origin", origin).set("Cookie", cookie).attach("file", buffer, { filename: name, contentType });
}

it("I01 and S01: indexes files, scopes downloads and deduplication, and stores physical locators", async () => {
  const a = await account("a");
  const b = await account("b");
  const result = await upload(a.cookie, policy(30), "policy.pdf", "application/pdf").expect(202);
  const id = result.body.document.id as string;
  expect(result.body.document.status).toBe("queued");
  await upload(a.cookie, policy(30), "different.pdf", "application/pdf").expect(409)
    .expect(({ body }) => expect(body.error.documentId).toBe(id));
  const leased = await claim(env.db);
  if (!leased) throw new Error("No lease");
  await request(app).get("/api/v1/documents/" + id).set("Cookie", a.cookie).expect(200)
    .expect(({ body }) => expect(body.status).toBe("processing"));
  expect(await processJob(env.db, env.settings, testAi(), leased)).toBe(true);
  const rows = await env.db.query("SELECT page_number,text FROM chunks WHERE owner_id=$1 AND document_id=$2 ORDER BY ordinal", [a.id,id]);
  expect(rows.rows[1]).toMatchObject({ page_number: 2, text: expect.stringContaining("30 days") });
  await request(app).get("/api/v1/documents/" + id + "/file?expectedVersion=1").set("Cookie", a.cookie)
    .expect(200).expect("Content-Disposition", /attachment/).expect("X-Content-Type-Options","nosniff");
  for (const path of ["/" + id, "/" + id + "/file"]) await request(app).get("/api/v1/documents" + path).set("Cookie", b.cookie).expect(404);
  await request(app).post("/api/v1/documents/" + id + "/retry").set("Origin", origin).set("Cookie", b.cookie).send({ expectedVersion: 1 }).expect(404);
  await upload(b.cookie, policy(30), "policy.pdf", "application/pdf").expect(202);
  const second = await claim(env.db);
  if (!second) throw new Error("No lease");
  await processJob(env.db, env.settings, testAi(), second);
});

it("I04 and I05: enforces upload limits and recovers a crashed lease with bounded embedding retry", async () => {
  const a = await account("worker");
  await upload(a.cookie, Buffer.from(""), "empty.txt", "text/plain").expect(422);
  await upload(a.cookie, Buffer.from([0xff,0x00]), "invalid.txt", "text/plain").expect(422);
  await upload(a.cookie, Buffer.alloc(env.settings.MAX_FILE_BYTES + 1, 65), "too-large.txt", "text/plain").expect(413);
  const result = await upload(a.cookie, Buffer.from("The reset window is 48 hours."), "valid.txt", "text/plain").expect(202);
  const old = await claim(env.db);
  if (!old) throw new Error("No lease");
  await env.db.query("UPDATE ingestion_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1", [old.id]);
  const next = await claim(env.db);
  if (!next) throw new Error("No recovered lease");
  expect(next.lease_token).not.toBe(old.lease_token);
  expect(await processJob(env.db, env.settings, testAi(), old)).toBe(false);
  const transient = { ...testAi(), embed: async () => { throw new ProviderError(true); } };
  expect(await processJob(env.db, env.settings, transient, next)).toBe(false);
  await env.db.query("UPDATE ingestion_jobs SET available_at=now() WHERE id=$1", [next.id]);
  const third = await claim(env.db);
  if (!third) throw new Error("No final lease");
  expect(third.attempts).toBe(3);
  expect(await processJob(env.db, env.settings, transient, third)).toBe(false);
  const id = result.body.document.id as string;
  await request(app).get("/api/v1/documents/" + id).set("Cookie", a.cookie).expect(200)
    .expect(({ body }) => expect(body).toMatchObject({ status: "failed", errorCode: "EMBEDDING_UNAVAILABLE" }));
  await request(app).post("/api/v1/documents/" + id + "/retry").set("Origin", origin).set("Cookie", a.cookie).send({ expectedVersion: 1 }).expect(202);
  const manual = await claim(env.db);
  if (!manual) throw new Error("No retried lease");
  expect(await processJob(env.db, env.settings, testAi(), manual)).toBe(true);
  const chunks = await env.db.query("SELECT count(*)::int AS count FROM chunks WHERE owner_id=$1 AND document_id=$2", [a.id,id]);
  expect(chunks.rows[0].count).toBe(1);
});

it("retries a throttled batch in place and publishes every PDF page once", async () => {
  const owner = await account("batch-retry");
  const bytes = pdf(Array.from({ length: 36 }, (_, index) => [{ text: `Synthetic exercise ${index + 1}.` }]));
  const uploadResponse = await upload(owner.cookie, bytes, "exercises.pdf", "application/pdf").expect(202);
  const id = uploadResponse.body.document.id as string;
  const job = await claim(env.db);
  if (!job) throw new Error("No job claimed for the multi-batch PDF");
  const ai = testAi();
  const batches: string[][] = [];
  expect(await processJob(env.db, env.settings, { ...ai, async embed(texts, signal, purpose) {
    batches.push(texts);
    if (batches.length === 2) throw new ProviderError(true, "AI_UNAVAILABLE", 10, 429);
    return ai.embed(texts, signal, purpose);
  } }, job)).toBe(true);

  expect(batches.map((batch) => batch.length)).toEqual([32, 4, 4]);
  expect(batches[2]).toEqual(batches[1]);
  const { rows } = await env.db.query("SELECT page_number FROM chunks WHERE owner_id=$1 AND document_id=$2 ORDER BY ordinal", [owner.id,id]);
  expect(rows.map(({ page_number }) => page_number)).toEqual(Array.from({ length: 36 }, (_, index) => index + 1));
});

it("embeds identical text once and keeps each physical PDF page searchable", async () => {
  const owner = await account("duplicate-passages");
  const text = "This instruction is printed on two pages.";
  const response = await upload(owner.cookie, pdf([[{ text }], [{ text }]]), "instructions.pdf", "application/pdf").expect(202);
  const job = await claim(env.db);
  if (!job) throw new Error("No job claimed for the duplicate passages");
  const ai = testAi();
  const inputs: string[] = [];
  expect(await processJob(env.db, env.settings, { ...ai, async embed(texts, signal, purpose) {
    inputs.push(...texts);
    return ai.embed(texts, signal, purpose);
  } }, job)).toBe(true);
  expect(inputs).toEqual([text]);
  const { rows } = await env.db.query("SELECT page_number,text FROM chunks WHERE owner_id=$1 AND document_id=$2 ORDER BY ordinal",
    [owner.id, response.body.document.id]);
  expect(rows).toEqual([{ page_number: 1, text }, { page_number: 2, text }]);
});
