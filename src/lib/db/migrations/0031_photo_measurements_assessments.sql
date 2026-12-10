-- Evolución con fotos, fase 3: medidas en mm sobre la foto y evaluación del médico (peor / igual / mejor).
-- Ambas son criterio clínico del profesional: las carga él/ella, nunca el agente de IA, y el paciente no las ve.

-- Una medida: se saca la foto con una regla o etiqueta de largo conocido, el médico marca los dos extremos de la
-- referencia y los dos de lo que mide. `points` guarda las marcas (coordenadas relativas 0..1 de la imagen) para poder
-- recalcular; `value_mm` es el resultado que el servidor calculó con esas marcas.
CREATE TABLE IF NOT EXISTS photo_measurements (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  photo_id        TEXT NOT NULL REFERENCES progress_photos(id),
  kind            TEXT NOT NULL DEFAULT 'largo',      -- largo | ancho | diametro | otro
  label           TEXT NOT NULL DEFAULT '',           -- "Lesión", "Arruga glabelar"…
  value_mm        NUMERIC(8,2) NOT NULL,
  points          TEXT NOT NULL,                      -- JSON { ref: {a,b,mm}, target: {a,b} }
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  deleted_at      TEXT
);
CREATE INDEX IF NOT EXISTS photo_measurements_photo ON photo_measurements (photo_id) WHERE deleted_at IS NULL;
ALTER TABLE photo_measurements ENABLE ROW LEVEL SECURITY;

-- Evaluación por control: una por seguimiento y fecha.
CREATE TABLE IF NOT EXISTS photo_assessments (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  case_id         TEXT NOT NULL REFERENCES progress_cases(id),
  assessed_on     TEXT NOT NULL,                      -- YYYY-MM-DD
  value           TEXT NOT NULL CHECK (value IN ('peor', 'igual', 'mejor')),
  note            TEXT NOT NULL DEFAULT '',
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  UNIQUE (case_id, assessed_on)
);
ALTER TABLE photo_assessments ENABLE ROW LEVEL SECURITY;
