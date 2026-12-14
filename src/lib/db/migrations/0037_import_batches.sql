-- Importaciones de pacientes desde archivos de otros sistemas (primero: consultorioMovil).
-- Cada importación es un "lote": sabemos qué fichas creó y a cuáles solo vinculó al consultorio,
-- así se puede deshacer entera sin tocar nada que el consultorio haya cargado después.
CREATE TABLE IF NOT EXISTS import_batches (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  source          TEXT NOT NULL,              -- 'csv-pacientes'
  filename        TEXT NOT NULL DEFAULT '',
  created_by      TEXT NOT NULL,              -- users.id de quien aplicó
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL,
  summary         TEXT NOT NULL DEFAULT '{}', -- JSON: contadores del resultado
  undone_at       TEXT
);
CREATE INDEX IF NOT EXISTS import_batches_org ON import_batches (organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS import_batch_patients (
  batch_id   TEXT NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES patients(id),
  created    BOOLEAN NOT NULL,   -- true: la ficha nació en este lote · false: ya existía y solo se vinculó
  joined     BOOLEAN NOT NULL,   -- true: este lote la sumó al consultorio (no estaba)
  PRIMARY KEY (batch_id, patient_id)
);

-- Como el resto de las tablas con datos de pacientes: solo el servidor (rol de la connection string) accede.
ALTER TABLE import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_batch_patients ENABLE ROW LEVEL SECURITY;
