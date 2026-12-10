import { createAi } from "@doclens/core/ai";
import { config } from "@doclens/core/config";
import { connect } from "@doclens/core/db";
import { createApp } from "./app.js";

const settings = config();
const ai = createAi(settings);
const db = connect(settings.DATABASE_URL);
db.on("error", () => console.error("Database connection interrupted"));
const server = createApp(db, settings, ai).listen(settings.PORT, "0.0.0.0", () => console.log("API listening"));
server.requestTimeout = 60000;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => { void db.end(); }));
}
