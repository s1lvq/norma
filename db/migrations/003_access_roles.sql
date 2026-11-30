-- 003_access_roles: рівень доступу користувача (RBAC).
-- users.role залишається посадою (вільний текст), права визначає access_role.
ALTER TABLE users
  ADD COLUMN access_role TEXT NOT NULL DEFAULT 'user',
  ADD CONSTRAINT users_access_role_chk CHECK (access_role IN ('user', 'admin'));
CREATE INDEX users_access_role_idx ON users (access_role) WHERE access_role = 'admin';
