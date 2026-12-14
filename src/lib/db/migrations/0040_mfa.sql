-- Segundo factor (TOTP) para el equipo. El secreto va cifrado a nivel de campo (DATA_ENCRYPTION_KEY),
-- como los datos clínicos: una copia de la base no alcanza para generar códigos.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret     TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ;   -- NULL = no activado todavía
-- Último paso de 30 s aceptado: un mismo código no se puede usar dos veces.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step  BIGINT;

-- Códigos de recuperación (si se pierde el teléfono). Solo se guarda el hash; cada uno sirve una vez.
CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
  id         BIGSERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS mfa_recovery_codes_user ON mfa_recovery_codes (user_id, code_hash);

ALTER TABLE mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mfa_recovery_codes FROM anon, authenticated;
