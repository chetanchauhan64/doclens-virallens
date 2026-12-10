import pg, { type PoolClient } from "pg";

export function connect(url: string) {
  return new pg.Pool({ connectionString: url, max: 12, connectionTimeoutMillis: 5000, statement_timeout: 15000 });
}

export type Database = ReturnType<typeof connect>;

export async function transaction<T>(db: Database, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function ownerRevision(client: PoolClient, owner: string) {
  const { rows } = await client.query<{ revision: string }>(
    "SELECT corpus_revision AS revision FROM users WHERE id = $1 FOR UPDATE", [owner],
  );
  if (!rows[0]) throw new Error("Owner no longer exists");
  return Number(rows[0].revision);
}

export async function invalidateCorpus(client: PoolClient, owner: string) {
  const { rows } = await client.query<{ corpus_revision: string }>(
    "UPDATE users SET corpus_revision = corpus_revision + 1 WHERE id = $1 RETURNING corpus_revision", [owner],
  );
  await client.query("DELETE FROM chats WHERE owner_id = $1", [owner]);
  await client.query("DELETE FROM notes WHERE owner_id = $1", [owner]);
  return Number(rows[0]?.corpus_revision);
}
