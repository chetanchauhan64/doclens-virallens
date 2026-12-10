import express from "express";
import helmet from "helmet";
import { checkDatabase } from "@doclens/core/migrate";
import type { Config } from "@doclens/core/config";
import type { Database } from "@doclens/core/db";

export function createApp(db: Database, settings: Config) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.get("/health/live", (_req, res) => { res.json({ status: "ok" }); });
  app.get("/health/ready", async (_req, res) => {
    try {
      await checkDatabase(db, settings.EMBEDDING_MODEL);
      res.json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  return app;
}
