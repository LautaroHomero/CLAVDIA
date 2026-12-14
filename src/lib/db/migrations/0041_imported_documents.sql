-- Historias clínicas que vienen de otro sistema (PDF), ligadas a UN paciente y a UN profesional.
-- Son dato clínico: se leen con la misma regla que la historia clínica (solo el/la profesional que las subió,
-- en su consultorio). El archivo vive en el bucket privado; acá solo quedan sus metadatos.
CREATE TABLE IF NOT EXISTS imported_documents (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  patient_id      TEXT NOT NULL REFERENCES patients(id),
  provider_id     TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'historia',
  filename        TEXT NOT NULL DEFAULT '',
  size_bytes      INTEGER NOT NULL DEFAULT 0,
  period          TEXT NOT NULL DEFAULT '',   -- texto libre: «2019 a 2024»
  source          TEXT NOT NULL DEFAULT '',   -- «Sistema anterior del consultorio»
  sha256          TEXT,                       -- huella: evita cargar dos veces el mismo archivo
  storage_path    TEXT NOT NULL,
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  uploaded_at     TEXT,                       -- vacío hasta que se verifica la subida
  deleted_at      TEXT
);
CREATE INDEX IF NOT EXISTS imported_documents_patient ON imported_documents (organization_id, patient_id, created_at DESC);

ALTER TABLE imported_documents ENABLE ROW LEVEL SECURITY;
