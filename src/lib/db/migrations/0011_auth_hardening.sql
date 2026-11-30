-- Endurecimiento de autenticación.
-- 1) Límite de intentos (anti fuerza bruta) para login y pedidos de código.
-- 2) Sesiones revocables: una cookie emitida antes de `sessions_valid_after` deja de valer.

CREATE TABLE IF NOT EXISTS auth_throttle (
  key          TEXT PRIMARY KEY,          -- p.ej. "login:id:30111222", "login:ip:1.2.3.4"
  failures     INTEGER NOT NULL DEFAULT 0,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS sessions_valid_after TIMESTAMPTZ;
