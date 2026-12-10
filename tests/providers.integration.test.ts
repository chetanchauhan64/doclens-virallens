import request from "supertest";
import { expect, it } from "vitest";
import { checkDatabase, migrate } from "@doclens/core/migrate";
import { createApp } from "../apps/api/src/app.js";
import { claim, processJob } from "../apps/worker/src/jobs.js";
import { testAi } from "./fixtures/fake-ai.js";
import { freshTestDatabase } from "./test-db.js";

it("switches an empty index while preserving uploads and blocks a switch with active or indexed work", async () => {
  const { db, settings } = await freshTestDatabase();
  const app = createApp(db, settings);
  const origin = settings.APP_ORIGIN;
  const nextModel = "gemini-embedding-2";
  try {
    const account = await request(app).post("/api/v1/auth/signup").set("Origin", origin)
      .send({ email: "profile-fixture@example.test", password: "disposable test password" }).expect(201);
    const cookie = (account.get("Set-Cookie") as unknown as string[])[0]!;
    const uploaded = await request(app).post("/api/v1/documents").set("Origin", origin).set("Cookie", cookie)
      .attach("file", Buffer.from("The demo fare is 64 EUR."), "fixture.txt").expect(202);
    await migrate(db, nextModel);
    await checkDatabase(db, nextModel);
    expect(await claim(db, settings.EMBEDDING_MODEL)).toBeNull();

    const job = await claim(db, nextModel);
    if (!job) throw new Error("The new provider could not claim the original upload.");
    expect(job.document_id).toBe(uploaded.body.document.id);
    await expect(migrate(db, settings.EMBEDDING_MODEL)).rejects.toThrow("current embedding model is in use");
    expect(await processJob(db, { ...settings, EMBEDDING_MODEL: nextModel }, testAi(), job)).toBe(true);
    await expect(migrate(db, settings.EMBEDDING_MODEL)).rejects.toThrow("current embedding model is in use");
    await checkDatabase(db, nextModel);
  } finally {
    await db.end();
  }
});
