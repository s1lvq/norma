-- 004_groups_and_ownership: групи (тариф «Команда»), належність даних власнику, ліміти використання.
--   * groups / group_members — спільний акаунт команди; роль учасника: member або admin;
--   * internal_documents, notifications, document_subscriptions належать користувачеві або групі;
--   * comparison_usage — облік порівнянь для місячного ліміту тарифу «Базовий».
-- Наявні дані без власника передаються найпершому зареєстрованому користувачеві.

-- ---------- 1. Групи ----------
CREATE TABLE groups (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  plan_paid_until TIMESTAMPTZ,
  trial_ends_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE group_members (
  group_id    INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  member_role TEXT    NOT NULL CHECK (member_role IN ('member', 'admin')),
  joined_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, user_id)
);

-- Тариф «Команда» тепер належить групі, а не окремому користувачеві.
DO $$
DECLARE
  u   RECORD;
  gid INTEGER;
BEGIN
  FOR u IN SELECT id, name, plan_paid_until, trial_ends_at FROM users WHERE plan = 'team' LOOP
    INSERT INTO groups (name, plan_paid_until, trial_ends_at)
    VALUES ('Команда ' || u.name, u.plan_paid_until, u.trial_ends_at)
    RETURNING id INTO gid;
    INSERT INTO group_members (group_id, user_id, member_role) VALUES (gid, u.id, 'admin');
  END LOOP;
END $$;

UPDATE users SET plan = 'free', plan_paid_until = NULL, trial_ends_at = NULL WHERE plan = 'team';
ALTER TABLE users DROP CONSTRAINT users_plan_chk;
ALTER TABLE users ADD CONSTRAINT users_plan_chk CHECK (plan IN ('free', 'pro'));

-- ---------- 2. Внутрішні документи ----------
ALTER TABLE internal_documents
  ADD COLUMN owner_user_id INTEGER REFERENCES users(id)  ON DELETE CASCADE,
  ADD COLUMN group_id      INTEGER REFERENCES groups(id) ON DELETE CASCADE;
UPDATE internal_documents SET owner_user_id = (SELECT MIN(id) FROM users);
DELETE FROM internal_documents WHERE owner_user_id IS NULL;
ALTER TABLE internal_documents
  ADD CONSTRAINT internal_documents_owner_chk CHECK ((owner_user_id IS NULL) <> (group_id IS NULL)),
  DROP CONSTRAINT internal_documents_title_key;
CREATE UNIQUE INDEX internal_documents_user_title_uq  ON internal_documents (owner_user_id, title) WHERE owner_user_id IS NOT NULL;
CREATE UNIQUE INDEX internal_documents_group_title_uq ON internal_documents (group_id, title)      WHERE group_id IS NOT NULL;

-- ---------- 3. Підписки на акти ----------
CREATE TABLE document_subscriptions (
  id            SERIAL PRIMARY KEY,
  document_id   INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  owner_user_id INTEGER REFERENCES users(id)  ON DELETE CASCADE,
  group_id      INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((owner_user_id IS NULL) <> (group_id IS NULL))
);
CREATE UNIQUE INDEX document_subscriptions_user_uq  ON document_subscriptions (document_id, owner_user_id) WHERE owner_user_id IS NOT NULL;
CREATE UNIQUE INDEX document_subscriptions_group_uq ON document_subscriptions (document_id, group_id)      WHERE group_id IS NOT NULL;

INSERT INTO document_subscriptions (document_id, owner_user_id)
SELECT d.id, (SELECT MIN(id) FROM users) FROM documents d
WHERE d.subscribed AND EXISTS (SELECT 1 FROM users);
ALTER TABLE documents DROP COLUMN subscribed;

-- ---------- 4. Сповіщення ----------
ALTER TABLE notifications
  ADD COLUMN owner_user_id INTEGER REFERENCES users(id)  ON DELETE CASCADE,
  ADD COLUMN group_id      INTEGER REFERENCES groups(id) ON DELETE CASCADE;
UPDATE notifications SET owner_user_id = (SELECT MIN(id) FROM users);
DELETE FROM notifications WHERE owner_user_id IS NULL;
ALTER TABLE notifications
  ADD CONSTRAINT notifications_owner_chk CHECK ((owner_user_id IS NULL) <> (group_id IS NULL));
DROP INDEX notifications_inbox_idx;
CREATE INDEX notifications_user_idx  ON notifications (owner_user_id, seen, id DESC) WHERE owner_user_id IS NOT NULL;
CREATE INDEX notifications_group_idx ON notifications (group_id, seen, id DESC)      WHERE group_id IS NOT NULL;

-- ---------- 5. Облік порівнянь для місячного ліміту ----------
CREATE TABLE comparison_usage (
  user_id       INTEGER NOT NULL REFERENCES users(id)       ON DELETE CASCADE,
  comparison_id INTEGER NOT NULL REFERENCES comparisons(id) ON DELETE CASCADE,
  used_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, comparison_id)
);
CREATE INDEX comparison_usage_month_idx ON comparison_usage (user_id, used_at);
