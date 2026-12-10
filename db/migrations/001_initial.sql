CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_normalized text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  corpus_revision bigint NOT NULL DEFAULT 0 CHECK (corpus_revision >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_owner ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('application/pdf', 'text/plain')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','ready','failed')),
  page_count integer CHECK (page_count > 0),
  warnings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(warnings) = 'array'),
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, id),
  UNIQUE (owner_id, id, version),
  UNIQUE (owner_id, sha256)
);
CREATE INDEX documents_status ON documents(owner_id, status);
CREATE TABLE document_files (
  owner_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version integer NOT NULL,
  content bytea NOT NULL CHECK (octet_length(content) > 0),
  PRIMARY KEY (owner_id, document_id, version),
  FOREIGN KEY (owner_id, document_id, version) REFERENCES documents(owner_id,id,version) ON DELETE CASCADE
);
CREATE TABLE chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version integer NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  page_number integer,
  line_start integer,
  line_end integer,
  text text NOT NULL CHECK (length(text) > 0),
  token_count integer NOT NULL CHECK (token_count BETWEEN 1 AND 1000),
  embedding vector(1536) NOT NULL,
  search_tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED,
  UNIQUE (owner_id, document_id, version, ordinal),
  FOREIGN KEY (owner_id, document_id, version) REFERENCES documents(owner_id,id,version) ON DELETE CASCADE,
  CHECK ((page_number IS NOT NULL AND page_number > 0 AND line_start IS NULL AND line_end IS NULL)
     OR (page_number IS NULL AND line_start IS NOT NULL AND line_end IS NOT NULL AND line_start > 0 AND line_end >= line_start))
);
CREATE INDEX chunks_search ON chunks USING gin(search_tsv);
CREATE TABLE ingestion_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version integer NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','processing','completed','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease_token uuid,
  lease_until timestamptz,
  available_at timestamptz NOT NULL DEFAULT now(),
  last_error_code text,
  UNIQUE (owner_id, document_id, version),
  FOREIGN KEY (owner_id, document_id, version) REFERENCES documents(owner_id,id,version) ON DELETE CASCADE,
  CHECK ((state = 'processing' AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
      OR (state <> 'processing' AND lease_token IS NULL AND lease_until IS NULL))
);
CREATE INDEX ingestion_jobs_claim ON ingestion_jobs(state, available_at, lease_until);
CREATE TABLE chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  corpus_revision bigint NOT NULL CHECK (corpus_revision >= 0),
  title text NOT NULL DEFAULT 'New chat',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id,id)
);
CREATE INDEX chats_recent ON chats(owner_id, updated_at DESC);
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  owner_id uuid NOT NULL,
  chat_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content jsonb NOT NULL,
  source_refs jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(source_refs) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id,chat_id) REFERENCES chats(owner_id,id) ON DELETE CASCADE
);
CREATE INDEX messages_chat ON messages(owner_id, chat_id, sequence);
CREATE TABLE embedding_profile (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  model text NOT NULL,
  dimensions integer NOT NULL CHECK (dimensions = 1536)
);
