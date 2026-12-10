import express from "express";
import helmet from "helmet";
import { checkDatabase } from "@doclens/core/migrate";
import type { Config } from "@doclens/core/config";
import type { Ai } from "@doclens/core/ai";
import { chatRoutes, sourceRoutes } from "./routes/chats.js";
import { noteRoutes } from "./routes/notes.js";
import { documentRoutes } from "./routes/documents.js";
import { authenticate, authRoutes } from "./routes/auth.js";
import { errors, missing, requestPolicy } from "./middleware/http.js";
import type { Database } from "@doclens/core/db";

export function createApp(db: Database, settings: Config, ai?: Ai) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(requestPolicy(settings.APP_ORIGIN, settings.TELEMETRY_ENABLED));
  app.use(express.json({ limit: "12kb" }));
  app.get("/health/live", (_req, res) => { res.json({ status: "ok" }); });
  app.get("/health/ready", async (_req, res) => {
    try {
      await checkDatabase(db, settings.EMBEDDING_MODEL);
      res.json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  app.use("/api/v1/auth", (_req, res, next) => {
    res.set("X-DocLens-AI-Provider", settings.AI_PROVIDER);
    next();
  }, authRoutes(db, settings.COOKIE_SECURE, settings.TRUST_WEB_CLIENT_IP));
  app.use("/api/v1/documents", authenticate(db), documentRoutes(db, settings));
  if (ai) app.use("/api/v1/chats", authenticate(db), chatRoutes(db, ai, settings.EMBEDDING_MODEL));
  app.use("/api/v1/notes", authenticate(db), noteRoutes(db));
  app.use("/api/v1/sources", authenticate(db), sourceRoutes(db));
  app.use((_req, _res, next) => next(missing()));
  app.use(errors);
  return app;
}
