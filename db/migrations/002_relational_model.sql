-- 002_relational_model: реляційна модель предметної області.
--   * текстові дати -> DATE / TIMESTAMPTZ;
--   * CHECK-обмеження на перелічувані значення та діапазони;
--   * параметри методу й словники — типізовані таблиці замість JSON у settings;
--   * результат порівняння (збіги вузлів, зміни, фрагменти) — таблиці замість JSON-блобів.
-- Порівняння є похідними даними (перераховуються з редакцій), тому старий кеш очищується.

-- ---------- 1. Типи часу ----------
ALTER TABLE documents
  ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at::timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT NOW();
ALTER TABLE editions
  ALTER COLUMN ed_date    TYPE DATE        USING ed_date::date,
  ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at::timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT NOW();
ALTER TABLE internal_documents
  ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at::timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT NOW();
ALTER TABLE notifications
  ALTER COLUMN old_ed_date TYPE DATE        USING old_ed_date::date,
  ALTER COLUMN new_ed_date TYPE DATE        USING new_ed_date::date,
  ALTER COLUMN created_at  TYPE TIMESTAMPTZ USING created_at::timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at  SET DEFAULT NOW();
ALTER TABLE users
  ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at::timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT NOW();
ALTER TABLE sessions
  ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at::timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT NOW();

-- ---------- 2. Обмеження цілісності ----------
ALTER TABLE editions
  ADD CONSTRAINT editions_source_type_chk CHECK (source_type IN ('seed', 'open_data', 'html_upload', 'text_paste')),
  ADD CONSTRAINT editions_content_hash_chk CHECK (content_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE users
  ADD CONSTRAINT users_plan_chk CHECK (plan IN ('free', 'pro', 'team')),
  ADD CONSTRAINT users_email_lower_chk CHECK (email = lower(email));
ALTER TABLE notifications
  ADD CONSTRAINT notifications_counts_chk CHECK (high_count >= 0 AND total_count >= high_count);

CREATE INDEX IF NOT EXISTS notifications_inbox_idx    ON notifications (seen, id DESC);
CREATE INDEX IF NOT EXISTS provisions_document_idx    ON provisions (document_id);
CREATE INDEX IF NOT EXISTS provision_refs_provision_idx ON provision_refs (provision_id);
CREATE INDEX IF NOT EXISTS provision_refs_target_idx  ON provision_refs (act_code, node_path);
CREATE INDEX IF NOT EXISTS sessions_user_idx          ON sessions (user_id);

-- ---------- 3. Параметри методу та словники ----------
CREATE TABLE method_params (
  id           SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  wt           DOUBLE PRECISION NOT NULL CHECK (wt BETWEEN 0 AND 1),
  wl           DOUBLE PRECISION NOT NULL CHECK (wl BETWEEN 0 AND 1),
  wp           DOUBLE PRECISION NOT NULL CHECK (wp BETWEEN 0 AND 1),
  theta        DOUBLE PRECISION NOT NULL CHECK (theta   BETWEEN 0 AND 1),
  theta_m      DOUBLE PRECISION NOT NULL CHECK (theta_m BETWEEN 0 AND 1),
  delta        DOUBLE PRECISION NOT NULL CHECK (delta   BETWEEN 0 AND 1),
  dict_version TEXT NOT NULL
);

CREATE TABLE dictionary_terms (
  category TEXT    NOT NULL CHECK (category IN ('obligation', 'right', 'prohibition', 'condition', 'unit')),
  position INTEGER NOT NULL CHECK (position >= 0),
  term     TEXT    NOT NULL,
  PRIMARY KEY (category, position),
  UNIQUE (category, term)
);

CREATE TABLE significance_weights (
  content_type TEXT PRIMARY KEY,
  weight       DOUBLE PRECISION NOT NULL CHECK (weight BETWEEN 0 AND 1)
);

INSERT INTO method_params (wt, wl, wp, theta, theta_m, delta, dict_version)
SELECT (v->>'wt')::float8, (v->>'wl')::float8, (v->>'wp')::float8,
       (v->>'theta')::float8, (v->>'theta_m')::float8, (v->>'delta')::float8, v->>'dict_version'
FROM (SELECT value::jsonb AS v FROM settings WHERE key = 'method_params') s;

INSERT INTO dictionary_terms (category, position, term)
SELECT c.category, t.ord - 1, t.term
FROM (SELECT value::jsonb AS v FROM settings WHERE key = 'dictionaries') s,
     LATERAL (VALUES ('obligation',  s.v->'modality'->'obligation'),
                     ('right',       s.v->'modality'->'right'),
                     ('prohibition', s.v->'modality'->'prohibition'),
                     ('condition',   s.v->'conditions'),
                     ('unit',        s.v->'units')) AS c(category, arr),
     LATERAL jsonb_array_elements_text(c.arr) WITH ORDINALITY AS t(term, ord)
ON CONFLICT DO NOTHING;

INSERT INTO significance_weights (content_type, weight)
SELECT w.key, w.value::float8
FROM (SELECT value::jsonb AS v FROM settings WHERE key = 'dictionaries') s,
     LATERAL jsonb_each_text(s.v->'weights') AS w;

DROP TABLE settings;

-- ---------- 4. Результати порівняння ----------
DELETE FROM comparisons;  -- notifications.comparison_id -> NULL (ON DELETE SET NULL)

ALTER TABLE comparisons
  DROP COLUMN params_json,
  DROP COLUMN stats_json,
  DROP COLUMN pairs_json,
  DROP COLUMN changes_json,
  ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at::timestamp AT TIME ZONE 'UTC',
  ALTER COLUMN created_at SET DEFAULT NOW(),
  ADD COLUMN wt           DOUBLE PRECISION NOT NULL CHECK (wt BETWEEN 0 AND 1),
  ADD COLUMN wl           DOUBLE PRECISION NOT NULL CHECK (wl BETWEEN 0 AND 1),
  ADD COLUMN wp           DOUBLE PRECISION NOT NULL CHECK (wp BETWEEN 0 AND 1),
  ADD COLUMN theta        DOUBLE PRECISION NOT NULL CHECK (theta   BETWEEN 0 AND 1),
  ADD COLUMN theta_m      DOUBLE PRECISION NOT NULL CHECK (theta_m BETWEEN 0 AND 1),
  ADD COLUMN delta        DOUBLE PRECISION NOT NULL CHECK (delta   BETWEEN 0 AND 1),
  ADD COLUMN dict_version TEXT NOT NULL,
  ADD CONSTRAINT comparisons_status_chk CHECK (status IN ('completed', 'failed')),
  ADD CONSTRAINT comparisons_distinct_editions_chk CHECK (old_edition_id <> new_edition_id),
  ADD CONSTRAINT comparisons_run_uq UNIQUE (old_edition_id, new_edition_id, wt, wl, wp, theta, theta_m, delta, dict_version);

CREATE INDEX comparisons_document_idx ON comparisons (document_id, id DESC);
DROP INDEX IF EXISTS comparisons_lookup_idx;

CREATE TABLE comparison_stats (
  comparison_id        INTEGER PRIMARY KEY REFERENCES comparisons(id) ON DELETE CASCADE,
  nodes_old            INTEGER NOT NULL CHECK (nodes_old >= 0),
  nodes_new            INTEGER NOT NULL CHECK (nodes_new >= 0),
  pass1_anchored       INTEGER NOT NULL CHECK (pass1_anchored >= 0),
  pass2_matched        INTEGER NOT NULL CHECK (pass2_matched >= 0),
  pass3_moved          INTEGER NOT NULL CHECK (pass3_moved >= 0),
  alpha_anchor_share   DOUBLE PRECISION NOT NULL CHECK (alpha_anchor_share BETWEEN 0 AND 1),
  total_changes        INTEGER NOT NULL CHECK (total_changes >= 0),
  high_count           INTEGER NOT NULL CHECK (high_count >= 0),
  medium_count         INTEGER NOT NULL CHECK (medium_count >= 0),
  low_count            INTEGER NOT NULL CHECK (low_count >= 0),
  structural_count     INTEGER NOT NULL CHECK (structural_count >= 0),
  review_reduction_e   DOUBLE PRECISION NOT NULL,
  analysis_time_ms     DOUBLE PRECISION NOT NULL CHECK (analysis_time_ms >= 0),
  CHECK (high_count + medium_count + low_count = total_changes)
);

-- Відображення M ⊆ V_old × V_new, знайдене алгоритмом зіставлення (по одному запису на пару вузлів).
CREATE TABLE node_matches (
  comparison_id INTEGER  NOT NULL REFERENCES comparisons(id) ON DELETE CASCADE,
  ord           INTEGER  NOT NULL CHECK (ord >= 0),
  old_node_id   TEXT     NOT NULL,
  new_node_id   TEXT     NOT NULL,
  similarity    DOUBLE PRECISION NOT NULL CHECK (similarity BETWEEN 0 AND 1),
  pass_no       SMALLINT NOT NULL CHECK (pass_no IN (1, 2, 3)),
  PRIMARY KEY (comparison_id, old_node_id),
  UNIQUE (comparison_id, new_node_id),
  UNIQUE (comparison_id, ord)
);

-- Класифіковані зміни c ∈ C з оцінкою значущості S(c).
CREATE TABLE changes (
  id               SERIAL PRIMARY KEY,
  comparison_id    INTEGER  NOT NULL REFERENCES comparisons(id) ON DELETE CASCADE,
  seq              INTEGER  NOT NULL CHECK (seq >= 1),
  old_node_id      TEXT,
  new_node_id      TEXT,
  old_path         TEXT     NOT NULL,
  new_path         TEXT     NOT NULL,
  context_path     TEXT,
  old_label        TEXT,
  new_label        TEXT,
  node_type        TEXT     NOT NULL,
  struct_type      TEXT     NOT NULL,
  content_types    TEXT[]   NOT NULL DEFAULT '{}',
  significance     DOUBLE PRECISION NOT NULL CHECK (significance BETWEEN 0 AND 1),
  level            TEXT     NOT NULL CHECK (level IN ('висока', 'середня', 'низька')),
  headline         TEXT,
  legal_effect     TEXT,
  affected_actors  TEXT[]   NOT NULL DEFAULT '{}',
  explanation      TEXT     NOT NULL,
  triggered_rules  TEXT[]   NOT NULL DEFAULT '{}',
  old_full_text    TEXT     NOT NULL,
  new_full_text    TEXT     NOT NULL,
  old_service_notes TEXT[]  NOT NULL DEFAULT '{}',
  new_service_notes TEXT[]  NOT NULL DEFAULT '{}',
  pass_no          SMALLINT CHECK (pass_no IN (1, 2, 3)),
  similarity       DOUBLE PRECISION CHECK (similarity BETWEEN 0 AND 1),
  UNIQUE (comparison_id, seq)
);
CREATE INDEX changes_level_idx         ON changes (comparison_id, level);
CREATE INDEX changes_content_types_idx ON changes USING GIN (content_types);

CREATE TABLE change_fragments (
  change_id   INTEGER NOT NULL REFERENCES changes(id) ON DELETE CASCADE,
  ord         INTEGER NOT NULL CHECK (ord >= 0),
  old_text    TEXT    NOT NULL,
  new_text    TEXT    NOT NULL,
  old_context TEXT    NOT NULL,
  new_context TEXT    NOT NULL,
  PRIMARY KEY (change_id, ord)
);
