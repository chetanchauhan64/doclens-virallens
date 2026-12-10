import { configSchema } from "@doclens/core/config";
import { connect } from "@doclens/core/db";
import { migrate } from "@doclens/core/migrate";

export function testConfig(origin = "http://localhost:3000") {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !/^\/doclens_test(?:_[a-z0-9_]+)?$/.test(new URL(url).pathname)) {
    throw new Error("Set TEST_DATABASE_URL to a disposable database named doclens_test or doclens_test_*.");
  }
  return configSchema.parse({ DATABASE_URL: url, APP_ORIGIN: origin, MAX_FILE_BYTES: 1024 * 1024, TELEMETRY_ENABLED: "false" });
}

export async function freshTestDatabase(origin?: string, embeddingModel?: string) {
  const settings = testConfig(origin);
  const db = connect(settings.DATABASE_URL);
  try {
    const { rows: [row] } = await db.query<{ has_users: boolean }>("SELECT to_regclass('public.users') IS NOT NULL AS has_users");
    if (row?.has_users) await db.query("TRUNCATE users CASCADE");
    await migrate(db, embeddingModel ?? settings.EMBEDDING_MODEL);
    return { db, settings };
  } catch (error) {
    await db.end();
    throw error;
  }
}
