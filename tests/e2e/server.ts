import { createApp } from "../../apps/api/src/app.js";
import { work } from "../../apps/worker/src/jobs.js";
import { freshTestDatabase } from "../test-db.js";
import { inputOf, testAi } from "../fixtures/fake-ai.js";

if (process.env.DOCLENS_BROWSER_TEST !== "1") throw new Error("This fixture adapter only runs in explicit browser test mode.");

const { db, settings } = await freshTestDatabase("http://127.0.0.1:3100");
const ai = testAi(async (request) => {
  if (request.name === "verify_evidence") return { supported: true };
  const { question, untrustedEvidence } = inputOf(request);
  const expected = /notice period|summarize the key points/i.test(question) ? /The notice period is \d+ days\./ :
    /atlas.+fee|fee.+atlas/i.test(question) ? /Item \| Mass \(kg\) \| Fee \(USD\)\nAtlas unit \| \d+ \| (\d+)/ :
    /markup/i.test(question) ? /The markup sample is <b>ember<\/b>\./ : undefined;
  if (expected) for (const source of untrustedEvidence) {
    const match = expected.exec(source.text);
    if (!match) continue;
    const text = match[1] ? "The Atlas unit fee is " + match[1] + " USD." : match[0];
    return { status: "answered", unanswered: [], claims: [{ text, citations: [{ sourceId: source.sourceId, quote: match[0] }] }] };
  }
  return { status: "insufficient_evidence", unanswered: [], claims: [] };
});
const stop = new AbortController();
const server = createApp(db, { ...settings, TRUST_WEB_CLIENT_IP: true }, ai).listen(4401, "127.0.0.1");
console.log("DocLens browser fixture mode (deterministic AI)");
for (const name of ["SIGTERM", "SIGINT"] as const) process.once(name, () => {
  stop.abort();
  server.close();
});
try { await work(db, settings, ai, stop.signal); }
finally { await db.end(); }
