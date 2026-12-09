-- Tiempos REALES de atención (instantes UTC ISO), medidos al empezar y al terminar la consulta.
-- `actual_start`/`actual_end` siguen siendo el reloj simulado de la agenda; estos dos son los medidos
-- y alimentan las estadísticas de cuánto tarda cada médico (y más adelante, mejores estimaciones).
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS started_at TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS finished_at TEXT;
CREATE INDEX IF NOT EXISTS appointments_provider_finished_idx ON appointments (provider_id, finished_at)
  WHERE finished_at IS NOT NULL;
