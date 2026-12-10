import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../apps/api/src/app.js";
import { freshTestDatabase } from "./test-db.js";
import { testAi } from "./fixtures/fake-ai.js";

const origin = "http://localhost:3000";
const prefix = "/api/v1";
let env: Awaited<ReturnType<typeof freshTestDatabase>>;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  env = await freshTestDatabase();
  app = createApp(env.db, env.settings, testAi());
});
afterAll(async () => { await env?.db.end(); });

async function signup(email: string) {
  const result = await request(app).post(prefix + "/auth/signup").set("Origin", origin)
    .send({ email, password: "a disposable fixture password" }).expect(201);
  return { cookie: (result.get("Set-Cookie") as unknown as string[])[0]!, id: result.body.id as string };
}

it("isolates notes and saved messages by owner and removes them on corpus updates", async () => {
  const alice = await signup("notes-alice@example.test");
  const bob = await signup("notes-bob@example.test");
  const create = await request(app).post(prefix + "/notes").set("Origin", origin).set("Cookie", alice.cookie)
    .send({ title: "A follow-up", body: "Schedule a follow-up.", corpusRevision: 0 }).expect(201);
  const id = create.body.id as string;
  await request(app).get(prefix + "/notes").set("Cookie", bob.cookie).expect(200).expect(({ body }) => expect(body.notes).toEqual([]));
  await request(app).get(prefix + "/notes/" + id).set("Cookie", bob.cookie).expect(404);
  await request(app).put(prefix + "/notes/" + id).set("Origin", origin).set("Cookie", bob.cookie)
    .send({ title: "Foreign mutation", body: "Keep this out.", corpusRevision: 0 }).expect(404);
  await request(app).delete(prefix + "/notes/" + id + "?corpusRevision=0").set("Origin", origin).set("Cookie", bob.cookie).expect(404);
  await request(app).put(prefix + "/notes/" + id).set("Origin", origin).set("Cookie", alice.cookie)
    .send({ title: "Edited follow-up", body: "Set a new reminder.", corpusRevision: 0 }).expect(204);
  await request(app).get(prefix + "/notes/" + id).set("Cookie", alice.cookie).expect(200)
    .expect(({ body }) => expect(body).toMatchObject({ title: "Edited follow-up", body: "Set a new reminder." }));

  const chat = await request(app).post(prefix + "/chats").set("Origin", origin).set("Cookie", alice.cookie).send({}).expect(201);
  const { rows: [answer] } = await env.db.query<{ id: string }>(
    "INSERT INTO messages(owner_id,chat_id,role,content) VALUES ($1,$2,'assistant',$3) RETURNING id",
    [alice.id, chat.body.id, JSON.stringify({ status: "answered", claims: [{ text: "A synthetic answer.", citations: [1] }] })]);
  if (!answer) throw new Error("Fixture message could not be created");
  const pin = (cookie: string) => request(app).post(prefix + "/notes/pin").set("Origin", origin).set("Cookie", cookie)
    .send({ messageId: answer.id, corpusRevision: 0 });
  await pin(bob.cookie).expect(404);
  const first = await pin(alice.cookie).expect(201);
  await pin(alice.cookie).expect(201).expect(({ body }) => expect(body.id).toBe(first.body.id));
  await request(app).get(prefix + "/notes").set("Cookie", alice.cookie).expect(200)
    .expect(({ body }) => expect(body.notes).toEqual(expect.arrayContaining([expect.objectContaining({
      id: first.body.id, chatId: chat.body.id, messageId: answer.id, preview: "A synthetic answer.",
    })])));
  await request(app).delete(prefix + "/chats/" + chat.body.id).set("Origin", origin).set("Cookie", alice.cookie).expect(204);
  await request(app).get(prefix + "/notes/" + first.body.id).set("Cookie", alice.cookie).expect(404);

  const document = await request(app).post(prefix + "/documents").set("Origin", origin).set("Cookie", alice.cookie)
    .attach("file", Buffer.from("Synthetic operations note."), "operations.txt").expect(202);
  await request(app).delete(prefix + "/documents/" + document.body.document.id + "?expectedVersion=1")
    .set("Origin", origin).set("Cookie", alice.cookie).expect(200);
  await request(app).get(prefix + "/notes").set("Cookie", alice.cookie).expect(200)
    .expect(({ body }) => expect(body).toEqual({ corpusRevision: 1, notes: [] }));
  await request(app).post(prefix + "/notes").set("Origin", origin).set("Cookie", alice.cookie)
    .send({ title: "Stale draft", body: "A draft written under the old revision.", corpusRevision: 0 }).expect(409);
  expect((await env.db.query("SELECT 1 FROM notes WHERE owner_id=$1", [alice.id])).rowCount).toBe(0);
});
