-- Push nativo de la app móvil (Expo → FCM/APNs). Convive con `push_subscriptions`
-- (Web Push de la PWA): un usuario puede tener las dos. El token es único por
-- instalación; si Expo responde DeviceNotRegistered la fila se borra.
CREATE TABLE IF NOT EXISTS mobile_push_tokens (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform   TEXT NOT NULL DEFAULT '',   -- ios | android
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mobile_push_tokens_user_idx ON mobile_push_tokens (user_id);

ALTER TABLE mobile_push_tokens ENABLE ROW LEVEL SECURITY;
