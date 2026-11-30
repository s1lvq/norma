-- 005_authorship: хто додав спільний документ чи підписку (для прозорості в команді).
-- Особисті об'єкти авторством вважаються власником; спільні, створені раніше, автора не мають.
ALTER TABLE internal_documents
  ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
UPDATE internal_documents SET created_by = owner_user_id WHERE owner_user_id IS NOT NULL;

ALTER TABLE document_subscriptions
  ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
UPDATE document_subscriptions SET created_by = owner_user_id WHERE owner_user_id IS NOT NULL;
