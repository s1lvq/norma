-- 001_baseline: схема, яка існувала до появи системи міграцій.
-- Операції ідемпотентні, тому однаково працюють і на порожній БД, і на вже заповненій.

CREATE TABLE IF NOT EXISTS documents (
  id            SERIAL PRIMARY KEY,
  rada_id       TEXT    NOT NULL UNIQUE,
  title         TEXT    NOT NULL,
  kind          TEXT    NOT NULL,
  subscribed    BOOLEAN NOT NULL DEFAULT FALSE,
  last_modified TEXT,
  created_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS editions (
  id           SERIAL PRIMARY KEY,
  document_id  INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ed_date      TEXT    NOT NULL,
  source_type  TEXT    NOT NULL,
  raw_text     TEXT    NOT NULL,
  content_hash TEXT    NOT NULL,
  created_at   TEXT    NOT NULL,
  UNIQUE (document_id, ed_date)
);

CREATE TABLE IF NOT EXISTS comparisons (
  id             SERIAL PRIMARY KEY,
  document_id    INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  old_edition_id INTEGER NOT NULL REFERENCES editions(id)  ON DELETE CASCADE,
  new_edition_id INTEGER NOT NULL REFERENCES editions(id)  ON DELETE CASCADE,
  params_json    TEXT    NOT NULL,
  stats_json     TEXT    NOT NULL,
  pairs_json     TEXT    NOT NULL,
  changes_json   TEXT    NOT NULL,
  status         TEXT    NOT NULL,
  created_at     TEXT    NOT NULL,
  algo_version   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS internal_documents (
  id         SERIAL PRIMARY KEY,
  title      TEXT NOT NULL UNIQUE,
  version    TEXT NOT NULL,
  owner      TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provisions (
  id          SERIAL PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES internal_documents(id) ON DELETE CASCADE,
  clause_no   TEXT NOT NULL,
  summary     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provision_refs (
  id           SERIAL PRIMARY KEY,
  provision_id INTEGER NOT NULL REFERENCES provisions(id) ON DELETE CASCADE,
  act_code     TEXT NOT NULL,
  node_path    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id            SERIAL PRIMARY KEY,
  document_id   INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  old_ed_date   TEXT    NOT NULL,
  new_ed_date   TEXT    NOT NULL,
  comparison_id INTEGER REFERENCES comparisons(id) ON DELETE SET NULL,
  summary       TEXT    NOT NULL,
  high_count    INTEGER NOT NULL,
  total_count   INTEGER NOT NULL,
  seen          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  role           TEXT NOT NULL,
  password_hash  TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  plan           TEXT NOT NULL DEFAULT 'free',
  plan_paid_until TIMESTAMPTZ,
  trial_ends_at  TIMESTAMPTZ,
  trial_used     BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
