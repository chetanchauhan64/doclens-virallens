import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../apps/api/src/app.js";
import { freshTestDatabase } from "./test-db.js";

const origin = "http://localhost:3000";
let env: Awaited<ReturnType<typeof freshTestDatabase>>;
let app: ReturnType<typeof createApp>;
const password = "correct horse battery staple";

beforeAll(async () => {
  env = await freshTestDatabase();
  app = createApp(env.db, env.settings);
});
afterAll(async () => { await env?.db.end(); });

it("A01: normalizes signup, stores a hashed token and revokes it on logout", async () => {
  const response = await request(app).post("/api/v1/auth/signup").set("Origin", origin)
    .send({ email: " Account-A@Example.test ", password }).expect(201);
  const [cookie] = response.get("Set-Cookie") as unknown as string[];
  expect(cookie).toMatch(/HttpOnly; SameSite=Lax/);
  expect(response.body).toMatchObject({ email: "account-a@example.test", corpusRevision: 0 });
  const row = await env.db.query("SELECT length(s.token_hash) AS length, u.password_hash FROM sessions s JOIN users u ON s.user_id=u.id");
  expect(row.rows[0].length).toBe(32);
  expect(row.rows[0].password_hash).toMatch(/^\$argon2id\$/);
  await request(app).get("/api/v1/auth/me").set("Cookie", cookie!).expect("Cache-Control", "no-store").expect(200);
  await request(app).post("/api/v1/auth/logout").set("Origin", origin).set("Cookie", cookie!).expect(204);
  await request(app).get("/api/v1/auth/me").set("Cookie", cookie!).expect(401);
});

it("A02 and S05: blocks invalid origins, invalid sessions and repeated login attempts", async () => {
  const email = "account-b@example.test";
  await request(app).post("/api/v1/auth/signup").set("Origin", "https://unrelated.example").send({ email, password }).expect(403);
  const signup = await request(app).post("/api/v1/auth/signup").set("Origin", origin).send({ email, password }).expect(201);
  const [previous] = signup.get("Set-Cookie") as unknown as string[];
  await request(app).post("/api/v1/auth/signup").set("Origin", origin).send({ email: email.toUpperCase(), password }).expect(409);
  const login = await request(app).post("/api/v1/auth/login").set("Origin", origin).set("Cookie", previous!).send({ email, password }).expect(200);
  const [cookie] = login.get("Set-Cookie") as unknown as string[];
  await request(app).get("/api/v1/auth/me").set("Cookie", previous!).expect(401);
  await request(app).get("/api/v1/auth/me").set("Cookie", cookie!).expect(200);
  await env.db.query("UPDATE sessions SET expires_at=now() - interval '1 second' WHERE user_id=$1", [login.body.id]);
  await request(app).get("/api/v1/auth/me").set("Cookie", cookie!).expect(401);
  for (let index = 0; index < 7; index++) {
    await request(app).post("/api/v1/auth/login").set("Origin", origin).send({ email, password: "wrong-password" }).expect(401);
  }
  await request(app).post("/api/v1/auth/login").set("Origin", origin).send({ email, password })
    .expect(429).expect("Retry-After", /^\d+$/);
});

it("uses a trusted visitor IP bucket and ignores forwarded values when proxy trust is disabled", async () => {
  async function hit(instance: ReturnType<typeof createApp>, ip: string) {
    return request(instance).post("/api/v1/auth/login").set("Origin", origin)
      .set("X-DocLens-Client-IP", ip).send({});
  }
  const direct = createApp(env.db, env.settings);
  const proxied = createApp(env.db, { ...env.settings, TRUST_WEB_CLIENT_IP: true });
  for (let i = 0; i < 30; i++) {
    expect((await hit(direct, "192.0.2." + (i + 1))).status).toBe(422);
    expect((await hit(proxied, "192.0.2.10")).status).toBe(422);
  }
  expect((await hit(direct, "192.0.2.200")).status).toBe(429);
  expect((await hit(proxied, "192.0.2.10")).status).toBe(429);
  expect((await hit(proxied, "192.0.2.200")).status).toBe(422);
});
