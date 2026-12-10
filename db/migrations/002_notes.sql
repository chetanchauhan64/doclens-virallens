ALTER TABLE messages ADD UNIQUE (owner_id, id);

CREATE TABLE notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  corpus_revision bigint NOT NULL CHECK (corpus_revision >= 0),
  message_id uuid,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body text CHECK (char_length(body) BETWEEN 1 AND 4000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((message_id IS NULL) <> (body IS NULL)),
  FOREIGN KEY (owner_id, message_id) REFERENCES messages (owner_id, id) ON DELETE CASCADE,
  UNIQUE (owner_id, message_id)
);

CREATE INDEX notes_recent ON notes (owner_id, corpus_revision, updated_at DESC);
