import { config } from "@doclens/core/config";
import { checkDatabase } from "@doclens/core/migrate";
import { connect } from "@doclens/core/db";
import { createAi } from "@doclens/core/ai";
import { work } from "./jobs.js";

const settings = config();
const ai = createAi(settings);
const db = connect(settings.DATABASE_URL);
db.on("error", () => console.error("Worker database connection interrupted"));
const controller = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => controller.abort());
try {
  await checkDatabase(db, settings.EMBEDDING_MODEL);
  console.log("Ingestion worker listening");
  await work(db, settings, ai, controller.signal);
} finally {
  await db.end();
}
