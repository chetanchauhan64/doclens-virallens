import { createHash, randomBytes } from "node:crypto";
import argon2 from "argon2";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { credentials, type User } from "@doclens/shared";
import { transaction, type Database } from "@doclens/core/db";
import { ApiError, limit, requireJson, signedIn, unauthorized, visitorRateKey } from "../middleware/http.js";

const options = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
const sessionDays = 7;
const cookieName = "doclens_session";
const tokenHash = (token: string) => createHash("sha256").update(token).digest();
const invalid = () => new ApiError(401, "INVALID_CREDENTIALS", "The email or password is incorrect.");
type UserRow = { id: string; email_normalized: string; corpus_revision: string; password_hash: string };

function publicUser(row: UserRow): User {
  return { id: row.id, email: row.email_normalized, corpusRevision: Number(row.corpus_revision) };
}

function cookieToken(req: Request) {
  const matching = req.get("cookie")?.split(";").map((part) => part.trim()).filter((part) => part.startsWith(cookieName + "="));
  if (matching?.length !== 1) return undefined;
  const token = matching[0]?.slice(cookieName.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

export function authenticate(db: Database): RequestHandler {
  return async (req, res, next) => {
    const token = cookieToken(req);
    if (!token) throw unauthorized();
    const { rows } = await db.query<UserRow & { session_id: string }>(`
      SELECT u.id, u.email_normalized, u.corpus_revision, s.id AS session_id
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()
    `, [tokenHash(token)]);
    const row = rows[0];
    if (!row) throw unauthorized();
    res.locals.user = { ...publicUser(row), sessionId: row.session_id };
    next();
  };
}

export function authRoutes(db: Database, secure: boolean, trustWeb: boolean) {
  const router = Router();
  const cookie = { path: "/", httpOnly: true, sameSite: "lax" as const, secure };
  const ipLimit = limit(30, 15 * 60_000, (req) => visitorRateKey(req, trustWeb));
  const emailLimit = limit(10, 15 * 60_000, (_req, res) => res.locals.credentials.email);
  const parse: RequestHandler = (req, res, next) => {
    res.locals.credentials = credentials.parse(req.body);
    next();
  };
  const authInput = [ipLimit, requireJson, parse, emailLimit];
  let dummyHash: Promise<string> | undefined;

  async function establish(req: Request, res: Response, row: UserRow, status: number) {
    const token = randomBytes(32).toString("base64url");
    const previous = cookieToken(req);
    await transaction(db, async (client) => {
      if (previous) await client.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash(previous)]);
      await client.query("DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()", [row.id]);
      await client.query("INSERT INTO sessions(user_id, token_hash, expires_at) VALUES ($1,$2,now() + $3 * interval '1 day')",
        [row.id, tokenHash(token), sessionDays]);
    });
    res.cookie(cookieName, token, { ...cookie, maxAge: sessionDays * 24 * 60 * 60_000 });
    res.status(status).json(publicUser(row));
  }

  router.post("/signup", ...authInput, async (req, res) => {
    const { email, password } = res.locals.credentials as ReturnType<typeof credentials.parse>;
    const hash = await argon2.hash(password, options);
    const { rows } = await db.query<UserRow>(
      "INSERT INTO users(email_normalized,password_hash) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING *", [email, hash],
    );
    if (!rows[0]) throw new ApiError(409, "EMAIL_IN_USE", "An account already exists for this email.");
    await establish(req, res, rows[0], 201);
  });

  router.post("/login", ...authInput, async (req, res) => {
    const { email, password } = res.locals.credentials as ReturnType<typeof credentials.parse>;
    const { rows } = await db.query<UserRow>("SELECT * FROM users WHERE email_normalized = $1", [email]);
    const row = rows[0];
    const hash = row?.password_hash ?? await (dummyHash ??= argon2.hash(randomBytes(32), options));
    const verified = await argon2.verify(hash, password);
    if (!verified || !row) throw invalid();
    await establish(req, res, row, 200);
  });

  router.get("/me", authenticate(db), (_req, res) => {
    const { id, email, corpusRevision } = signedIn(res);
    res.json({ id, email, corpusRevision });
  });

  router.post("/logout", async (req, res) => {
    const token = cookieToken(req);
    if (token) await db.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash(token)]);
    res.clearCookie(cookieName, cookie);
    res.status(204).end();
  });
  return router;
}
