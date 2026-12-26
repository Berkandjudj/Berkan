-- Duo Chat, Datenbankschema Version 1

CREATE TABLE IF NOT EXISTS chats (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  config_json TEXT NOT NULL,              -- Auswahl für die nächste Nachricht
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id            TEXT PRIMARY KEY,
  chat_id       TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  client_key    TEXT NOT NULL UNIQUE,     -- verhindert doppelte Aufträge
  config_json   TEXT NOT NULL,            -- beim Absenden eingefroren
  slot_a        TEXT NOT NULL CHECK (slot_a IN ('openai', 'anthropic')),
  status        TEXT NOT NULL CHECK (status IN ('running', 'pausing', 'paused', 'stopped', 'done')),
  phase         TEXT NOT NULL CHECK (phase IN ('opening', 'discussion', 'final', 'direct')),
  round         INTEGER NOT NULL DEFAULT 0,
  summarize     INTEGER NOT NULL DEFAULT 0,
  solo_provider TEXT CHECK (solo_provider IN ('openai', 'anthropic')),
  pause_json    TEXT,
  context_json  TEXT NOT NULL,            -- IDs der mitgeschickten früheren Nachrichten
  created_at    INTEGER NOT NULL
);
-- Höchstens ein offener Auftrag je Chat, auch bei gleichzeitigen Anfragen.
CREATE UNIQUE INDEX IF NOT EXISTS one_open_job_per_chat
  ON jobs (chat_id) WHERE status IN ('running', 'pausing', 'paused');

CREATE TABLE IF NOT EXISTS messages (
  id              TEXT PRIMARY KEY,
  chat_id         TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  seq             INTEGER NOT NULL,
  client_key      TEXT UNIQUE,            -- nur bei Ergänzungen des Nutzers
  author          TEXT NOT NULL CHECK (author IN ('user', 'openai', 'anthropic')),
  target          TEXT NOT NULL CHECK (target IN ('user', 'openai', 'anthropic', 'both')),
  slot            TEXT CHECK (slot IN ('A', 'B')),
  kind            TEXT NOT NULL CHECK (kind IN ('task', 'addition', 'opening', 'turn', 'final', 'direct')),
  step_key        TEXT,
  attempt         INTEGER NOT NULL DEFAULT 1,
  round           INTEGER NOT NULL DEFAULT 0,
  reply_to_id     TEXT,
  status          TEXT NOT NULL CHECK (status IN ('running', 'complete', 'failed', 'stopped')),
  text            TEXT NOT NULL DEFAULT '',
  model_requested TEXT,
  model_served    TEXT,
  connection_id   TEXT,
  error_code      TEXT,
  error_text      TEXT,
  shared          INTEGER NOT NULL DEFAULT 1,
  created_at      INTEGER NOT NULL,
  finished_at     INTEGER,
  UNIQUE (chat_id, seq),
  UNIQUE (job_id, step_key, attempt)
);

CREATE TABLE IF NOT EXISTS connections (
  provider       TEXT PRIMARY KEY CHECK (provider IN ('openai', 'anthropic')),
  connection_id  TEXT,
  confirmed_at   INTEGER,                 -- Tarifbedingungen vom Nutzer bestätigt
  limit_reached  INTEGER NOT NULL DEFAULT 0,
  limit_until    INTEGER,
  limit_text     TEXT,
  checked_at     INTEGER
);

-- Verschlüsselte Berechtigungen (AES-256-GCM, eigener Schlüssel je Anbieter).
-- Der Hauptschlüssel liegt in .env, nie in dieser Datenbank.
CREATE TABLE IF NOT EXISTS credentials (
  provider TEXT PRIMARY KEY CHECK (provider IN ('openai', 'anthropic')),
  blob     BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS model_checks (
  provider      TEXT NOT NULL,
  model_id      TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  ok            INTEGER NOT NULL,
  reason        TEXT,
  checked_at    INTEGER NOT NULL,
  PRIMARY KEY (provider, model_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
