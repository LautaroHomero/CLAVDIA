-- Interconsultas / derivaciones que el profesional indica en la consulta (y firma).
-- `summary` es el resumen para el colega que recibe al paciente: va cifrado como el resto de lo clínico.
CREATE TABLE IF NOT EXISTS referrals (
  id               TEXT PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organizations(id),
  patient_id       TEXT NOT NULL REFERENCES patients(id),
  from_provider_id TEXT NOT NULL REFERENCES providers(id),
  consultation_id  TEXT REFERENCES consultations(id),
  specialty        TEXT NOT NULL,
  reason           TEXT NOT NULL,
  summary          TEXT NOT NULL,
  urgency          TEXT NOT NULL DEFAULT 'normal',   -- normal | preferente | urgente (lo que dijo el profesional)
  status           TEXT NOT NULL DEFAULT 'open',     -- open | booked | done
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS referrals_patient ON referrals (patient_id, created_at);
ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
