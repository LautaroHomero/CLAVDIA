-- Consulta con dictado (vista "Consulta" del médico): la conversación de la
-- consulta se transcribe en el navegador, el modelo la ordena en una nota
-- clínica + acciones propuestas, y el/la profesional revisa y FIRMA. Nada se
-- ejecuta (receta, orden, turno, mensaje) hasta la firma. Ver README §6.3.

CREATE TABLE IF NOT EXISTS consultations (
  id               TEXT PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organizations(id),
  provider_id      TEXT NOT NULL REFERENCES providers(id),
  patient_id       TEXT NOT NULL REFERENCES patients(id),
  appointment_id   TEXT REFERENCES appointments(id),
  status           TEXT NOT NULL DEFAULT 'draft',   -- draft | signed
  transcript       TEXT NOT NULL DEFAULT '[]',      -- JSON [{ speaker, text }]
  note             TEXT,                            -- JSON { motivo, subjetivo, examen, plan }
  proposals        TEXT NOT NULL DEFAULT '[]',      -- JSON acciones propuestas por el modelo
  executed         TEXT NOT NULL DEFAULT '[]',      -- JSON lo que se hizo al firmar
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  created_by       TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  signed_by        TEXT,
  signed_at        TEXT
);
CREATE INDEX IF NOT EXISTS consultations_patient ON consultations (patient_id, created_at);
CREATE INDEX IF NOT EXISTS consultations_provider ON consultations (provider_id, created_at);

-- Órdenes de laboratorio emitidas desde una consulta firmada.
CREATE TABLE IF NOT EXISTS lab_orders (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  patient_id      TEXT NOT NULL REFERENCES patients(id),
  provider_id     TEXT NOT NULL REFERENCES providers(id),
  consultation_id TEXT REFERENCES consultations(id),
  tests           TEXT NOT NULL,                    -- JSON string[]
  indication      TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'ordered',  -- ordered | resulted
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lab_orders_patient ON lab_orders (patient_id, created_at);
