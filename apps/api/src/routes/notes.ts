import { Router } from "express";
import { z } from "zod";
import { noteInput, notePinInput, revisionNumber, uuid, type Note, type NoteList } from "@doclens/shared";
import { ownerRevision, transaction, type Database } from "@doclens/core/db";
import { ApiError, limit, missing, requireJson, signedIn, staleCorpus, unauthorized } from "../middleware/http.js";

const fields = `n.id,n.message_id AS "messageId",m.chat_id AS "chatId",n.title,
  left(coalesce(n.body,m.content->'claims'->0->>'text',''),160) AS preview,n.updated_at AS "updatedAt"`;
const noteJoin = `FROM notes n LEFT JOIN messages m ON (m.owner_id,m.id)=(n.owner_id,n.message_id)`;
const limitReached = () => new ApiError(422, "NOTE_LIMIT", "Delete an older note to save a new one.");

export function noteRoutes(db: Database) {
  const router = Router();
  const writeLimit = limit(35, 60_000, (_req, res) => signedIn(res).id);

  router.get("/", async (_req, res) => {
    const { rows: [row] } = await db.query<{ corpus_revision: string; notes: Note[] }>(`
      SELECT u.corpus_revision,(SELECT coalesce(jsonb_agg(to_jsonb(list)), '[]')
      FROM (SELECT ${fields} ${noteJoin} WHERE n.owner_id=u.id AND n.corpus_revision=u.corpus_revision
      ORDER BY n.updated_at DESC,n.id) list) AS notes FROM users u WHERE u.id=$1`, [signedIn(res).id]);
    if (!row) throw unauthorized();
    res.json({ notes: row.notes, corpusRevision: Number(row.corpus_revision) } satisfies NoteList);
  });

  router.get("/:id", async (req, res) => {
    const { rows: [row] } = await db.query<Note & { body: string | null }>(`
      SELECT ${fields},n.body ${noteJoin} JOIN users u ON u.id=n.owner_id AND u.corpus_revision=n.corpus_revision
      WHERE n.owner_id=$1 AND n.id=$2`, [signedIn(res).id, uuid.parse(req.params.id)]);
    if (!row) throw missing();
    res.json(row);
  });

  router.post("/", writeLimit, requireJson, async (req, res) => {
    const owner = signedIn(res).id;
    const input = noteInput.parse(req.body);
    const id = await transaction(db, async (client) => {
      const revision = await ownerRevision(client, owner);
      if (revision !== input.corpusRevision) throw staleCorpus(revision);
      const { rows: [row] } = await client.query<{ id: string }>(`
        INSERT INTO notes(owner_id,corpus_revision,title,body)
        SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM notes WHERE owner_id=$1) < 60 RETURNING id`,
      [owner,revision,input.title,input.body]);
      if (!row) throw limitReached();
      return row.id;
    });
    res.status(201).json({ id });
  });

  router.post("/pin", writeLimit, requireJson, async (req, res) => {
    const owner = signedIn(res).id;
    const input = notePinInput.parse(req.body);
    const id = await transaction(db, async (client) => {
      const revision = await ownerRevision(client, owner);
      if (revision !== input.corpusRevision) throw staleCorpus(revision);
      const { rows: [message] } = await client.query<{ title: string; note_id: string | null }>(`
        SELECT c.title,n.id AS note_id FROM messages m
        JOIN chats c ON (c.owner_id,c.id)=(m.owner_id,m.chat_id) AND c.corpus_revision=$2
        LEFT JOIN notes n ON (n.owner_id,n.message_id)=(m.owner_id,m.id)
        WHERE m.owner_id=$1 AND m.id=$3 AND m.role='assistant' AND m.content->>'status' IN ('answered','partial')`,
      [owner,revision,input.messageId]);
      if (!message) throw missing();
      if (message.note_id) return message.note_id;
      const { rows: [note] } = await client.query<{ id: string }>(`
        INSERT INTO notes(owner_id,corpus_revision,title,message_id)
        SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM notes WHERE owner_id=$1) < 60 RETURNING id`,
      [owner,revision,message.title,input.messageId]);
      if (!note) throw limitReached();
      return note.id;
    });
    res.status(201).json({ id });
  });

  router.put("/:id", writeLimit, requireJson, async (req, res) => {
    const owner = signedIn(res).id;
    const id = uuid.parse(req.params.id);
    const input = noteInput.parse(req.body);
    await transaction(db, async (client) => {
      const revision = await ownerRevision(client, owner);
      if (revision !== input.corpusRevision) throw staleCorpus(revision);
      const result = await client.query(`
        UPDATE notes SET title=$4,body=$5,updated_at=now()
        WHERE owner_id=$1 AND id=$2 AND corpus_revision=$3 AND message_id IS NULL`,
      [owner,id,revision,input.title,input.body]);
      if (!result.rowCount) throw missing();
    });
    res.status(204).end();
  });

  router.delete("/:id", writeLimit, async (req, res) => {
    const owner = signedIn(res).id;
    const id = uuid.parse(req.params.id);
    const expected = z.coerce.number().pipe(revisionNumber).parse(req.query.corpusRevision);
    await transaction(db, async (client) => {
      const revision = await ownerRevision(client, owner);
      if (expected !== revision) throw staleCorpus(revision);
      const result = await client.query("DELETE FROM notes WHERE owner_id=$1 AND id=$2 AND corpus_revision=$3", [owner,id,revision]);
      if (!result.rowCount) throw missing();
    });
    res.status(204).end();
  });
  return router;
}
