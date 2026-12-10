import { performance } from "node:perf_hooks";
import request from "supertest";
import { configSchema } from "@doclens/core/config";
import { openAi, type Ai } from "@doclens/core/ai";
import { createApp } from "../apps/api/src/app.js";
import { claim, processJob } from "../apps/worker/src/jobs.js";
import { pdf } from "../tests/fixtures/documents.js";
import { inputOf, testAi } from "../tests/fixtures/fake-ai.js";
import { freshTestDatabase } from "../tests/test-db.js";

const mode = process.argv[2];
if (mode !== "--live" && mode !== "--fixture") throw new Error("Choose --live or --fixture for this synthetic evaluation.");
const origin = "http://localhost:3000";
const live = mode === "--live";
if (live && !process.env.OPENAI_API_KEY?.trim()) throw new Error("Set OPENAI_API_KEY locally to run live evaluation.");
const { db, settings: testSettings } = await freshTestDatabase(origin);
const settings = configSchema.parse({ ...process.env, DATABASE_URL: testSettings.DATABASE_URL, APP_ORIGIN: origin, COOKIE_SECURE: "false" });
const prefix = "/api/v1";

const schedule = pdf([
  [{ text: "Quarry operations | North annex", size: 18 }, { text: "Follow the instructions in the applicable permit.", y: 699 }],
  [{ text: "Night inspections begin at 9:15 pm on Tuesdays." }],
]);
const pricing = pdf([[{ text: "Ferry service charges", y: 752 },
  ...[["Route", "Distance (km)", "Fare (EUR)"], ["South pier", "12", "38"], ["West island", "27", "64"]]
    .flatMap((row, i) => row.map((text, j) => ({ text, x: [55,250,445][j], y: 700 - i * 25 }))),
]]);
const cases = [
  { question: "When do North annex night inspections begin?", filename: "quarry.pdf", page: 2,
    quote: "Night inspections begin at 9:15 pm on Tuesdays.", expected: "Night inspections begin at 9:15 pm on Tuesdays." },
  { question: "What is the fare to West island?", filename: "ferry.pdf", page: 1,
    quote: "Route | Distance (km) | Fare (EUR)\nSouth pier | 12 | 38\nWest island | 27 | 64", expected: "The West island fare is 64 EUR." },
  { question: "Who is the director of the ferry company?", filename: null, page: null, quote: null, expected: null },
];

const simulate = testAi(async (call) => {
  if (call.name === "verify_evidence") return { supported: true };
  const { question, untrustedEvidence } = inputOf(call);
  const found = cases.find((item) => item.question === question);
  if (found?.quote) {
    const match = untrustedEvidence.find((item) => item.text.includes(found.quote!));
    if (match) return { status: "answered", unanswered: [], claims: [{ text: found.expected, citations: [{ sourceId: match.sourceId, quote: found.quote }] }] };
  }
  return { status: "insufficient_evidence", unanswered: [], claims: [] };
});
const provider = live ? openAi(settings) : simulate;
let candidates: ReturnType<typeof inputOf>["untrustedEvidence"] = [];
const observed: Ai = {
  embed: (texts, signal) => provider.embed(texts, signal),
  structured(call) {
    if (call.name === "grounded_answer") candidates = inputOf(call).untrustedEvidence;
    return provider.structured(call);
  },
};
const app = request(createApp(db, settings, observed));
const records = [];

try {
  const account = await app.post(prefix + "/auth/signup").set("Origin", origin)
    .send({ email: "synthetic-evaluation@example.test", password: "disposable fixture password" }).expect(201);
  const cookie = (account.get("Set-Cookie") as unknown as string[])[0]!;
  for (const { name, bytes } of [{ name: "quarry.pdf", bytes: schedule }, { name: "ferry.pdf", bytes: pricing }]) {
    await app.post(prefix + "/documents").set("Cookie", cookie).set("Origin", origin).attach("file", bytes, { filename: name, contentType: "application/pdf" }).expect(202);
    const job = await claim(db);
    if (!job || !await processJob(db, settings, provider, job)) throw new Error("Synthetic fixture ingestion failed. Check the database and provider project.");
  }
  for (const item of cases) {
    // Independent chats keep each question's retrieval measurements independent.
    const chat = await app.post(prefix + "/chats").set("Cookie", cookie).set("Origin", origin).send({}).expect(201);
    candidates = [];
    const start = performance.now();
    const response = await app.post(prefix + "/chats/" + chat.body.id + "/messages").set("Cookie", cookie).set("Origin", origin)
      .send({ question: item.question, corpusRevision: chat.body.corpusRevision }).expect(200);
    const body = response.body as { status: string; claims: { text: string; citations: number[] }[];
      sources: { number: number; filename: string; page: number; quote: string }[] };
    const ms = Math.round(performance.now() - start);
    const expectedRetrieved = item.filename === null ? null : candidates.some((source) => source.filename === item.filename && source.page === item.page && source.text.includes(item.quote!));
    const citationsValid = body.claims.every((claim) => claim.citations.length && claim.citations.every((number) => body.sources.some((source) =>
      source.number === number && candidates.some((candidate) => candidate.filename === source.filename && candidate.page === source.page && candidate.text.includes(source.quote)))));
    const correctSource = body.sources.some((source) => source.filename === item.filename && source.page === item.page);
    const pass = item.expected === null ? body.status === "insufficient_evidence" && body.sources.length === 0 :
      expectedRetrieved && citationsValid && correctSource && body.claims.some((claim) => claim.text.toLowerCase().includes(item.expected!.toLowerCase()));
    records.push({ question: item.question, expected: item.expected ?? "Abstain", expectedFile: item.filename, page: item.page,
      retrieved: candidates.map(({ filename, page }) => ({ filename, page })), expectedRetrieved, observed: body, citationsValid, pass, ms });
  }
  const observedTimes = records.map(({ ms }) => ms).sort((a, b) => a - b);
  const percentile = (p: number) => observedTimes[Math.ceil(p * observedTimes.length) - 1];
  console.log(JSON.stringify({ mode, chatModel: live ? settings.CHAT_MODEL : "deterministic fixture", embeddingModel: live ? settings.EMBEDDING_MODEL : "feature hashing fixture",
    records, recallAt8: records.filter((record) => record.expectedRetrieved).length + "/" + records.filter((record) => record.expectedRetrieved !== null).length,
    abstention: records.filter((record) => record.expected === "Abstain" && record.pass).length + "/" + records.filter((record) => record.expected === "Abstain").length,
    latencyMs: { n: observedTimes.length, p50: percentile(.5), p95: percentile(.95) } }, null, 2));
  if (records.some((record) => !record.pass)) process.exitCode = 1;
} finally {
  await db.end();
}
