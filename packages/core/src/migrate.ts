import { readFile, readdir } from "node:fs/promises";
import { config } from "./config.js";
import { connect, transaction, type Database } from "./db.js";

const directory = new URL("../../../db/migrations/", import.meta.url);

export async function migrate(db: Database, model: string) {
  const filenames = (await readdir(directory)).filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  await transaction(db, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(44172051)");
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())");
    const applied = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    for (const file of filenames) {
      if (applied.rows.some(({ name }) => name === file)) continue;
      await client.query(await readFile(new URL(file, directory), "utf8"));
      await client.query("INSERT INTO schema_migrations(name) VALUES ($1)", [file]);
    }
    await client.query("INSERT INTO embedding_profile(model, dimensions) VALUES ($1, 1536) ON CONFLICT DO NOTHING", [model]);
    const { rows: [profile] } = await client.query<{ model: string }>("SELECT model FROM embedding_profile FOR UPDATE");
    if (profile?.model !== model) {
      const { rows: [usage] } = await client.query<{ in_use: boolean }>(`
        SELECT EXISTS (SELECT 1 FROM chunks) OR
          EXISTS (SELECT 1 FROM documents WHERE status IN ('processing', 'ready')) AS in_use`);
      if (usage?.in_use) {
        throw new Error("The current embedding model is in use. Preserve its configuration or reindex the library before switching.");
      }
      await client.query("UPDATE embedding_profile SET model=$1 WHERE singleton=true", [model]);
    }
    await checkDatabase(client, model);
  });
}

export async function checkDatabase(db: Pick<Database, "query">, model: string) {
  const result = await db.query(
    "SELECT 1 FROM schema_migrations m CROSS JOIN embedding_profile p WHERE m.name = '003_private_sql_access.sql' AND p.model = $1 AND p.dimensions = 1536",
    [model],
  );
  if (!result.rowCount) throw new Error("Apply migrations and use the configured embedding model. Model changes require reindexing.");
}

if (process.argv[1]?.endsWith("/migrate.ts")) {
  const settings = config();
  const db = connect(settings.DATABASE_URL);
  try {
    await migrate(db, settings.EMBEDDING_MODEL);
    console.log("Database migrations up to date");
  } catch (error) {
    console.error("Migration failed:", error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
