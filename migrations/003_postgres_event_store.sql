-- DARK RITUAL encrypted append-only economy event store.
-- Stream/version uniqueness is enforced by PostgreSQL; event bodies are
-- AES-256-GCM encrypted by the application before insertion.
CREATE TABLE IF NOT EXISTS dark_ritual_events (
  sequence_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id UUID NOT NULL UNIQUE,
  stream_id VARCHAR(160) NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  type VARCHAR(80) NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  encrypted_event TEXT NOT NULL,
  CONSTRAINT dark_ritual_events_stream_version_unique UNIQUE (stream_id, version)
);

CREATE INDEX IF NOT EXISTS dark_ritual_events_stream_sequence_idx
  ON dark_ritual_events (stream_id, sequence_id);

CREATE INDEX IF NOT EXISTS dark_ritual_events_occurred_at_idx
  ON dark_ritual_events (occurred_at);
