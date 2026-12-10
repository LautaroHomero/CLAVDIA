-- Evolución con fotos, fase 4b: compartir con el paciente por un enlace con vencimiento.
-- Opt-in por foto (el profesional elige cuáles), revocable, con conteo de vistas. El enlace lleva un token firmado
-- que apunta a esta fila; si la fila está revocada o vencida, el enlace no sirve aunque el token sea válido.
CREATE TABLE IF NOT EXISTS photo_shares (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  patient_id      TEXT NOT NULL REFERENCES patients(id),
  provider_id     TEXT NOT NULL REFERENCES providers(id),
  case_id         TEXT REFERENCES progress_cases(id),
  photo_ids       TEXT NOT NULL,              -- JSON ["ph_…", …]: solo estas fotos se ven por el enlace
  expires_at      TEXT NOT NULL,              -- ISO
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  revoked_at      TEXT,
  view_count      INTEGER NOT NULL DEFAULT 0,
  last_viewed_at  TEXT
);
CREATE INDEX IF NOT EXISTS photo_shares_patient ON photo_shares (patient_id, organization_id, provider_id);
ALTER TABLE photo_shares ENABLE ROW LEVEL SECURITY;
