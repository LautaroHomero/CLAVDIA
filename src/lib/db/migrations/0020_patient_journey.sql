-- Recorrido del paciente antes del turno.
--   confirmed_at: confirmó desde el recordatorio (un toque).
--   intake:       pre-consulta que completó el paciente (motivo, síntomas, medicación, estudios). Cifrado.
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS confirmed_at TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS intake TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS intake_at TEXT;

-- Lista de espera: "avisame si se libera algo antes". Al cancelarse un turno, se ofrece el horario
-- a los primeros de la lista; el primero que lo toma, se lo queda.
CREATE TABLE IF NOT EXISTS waitlist (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  provider_id     TEXT REFERENCES providers(id),        -- NULL = cualquier profesional del consultorio
  patient_id      TEXT NOT NULL REFERENCES patients(id),
  appointment_id  TEXT REFERENCES appointments(id),     -- si ya tiene turno y lo quiere adelantar
  before_date     TEXT NOT NULL,                        -- quiere algo antes de esta fecha (YYYY-MM-DD, excluida)
  status          TEXT NOT NULL DEFAULT 'waiting',      -- waiting | done | cancelled
  last_offer_at   TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS waitlist_open ON waitlist (organization_id, status, created_at);
ALTER TABLE waitlist ENABLE ROW LEVEL SECURITY;
