-- Evolución con fotos (antes / después): el/la profesional guarda fotos clínicas de un tratamiento
-- (p. ej. botox) y las compara en el tiempo. Cada foto guarda la imagen reducida (`data`) y una
-- miniatura (`thumb`) ya generadas en el navegador. Se sirven siempre por un endpoint autenticado,
-- nunca con una URL pública. `visible_to_patient` decide si el paciente la ve en su app.
CREATE TABLE IF NOT EXISTS progress_photos (
  id                 TEXT PRIMARY KEY,
  organization_id    TEXT NOT NULL REFERENCES organizations(id),
  patient_id         TEXT NOT NULL REFERENCES patients(id),
  provider_id        TEXT NOT NULL REFERENCES providers(id),
  treatment          TEXT NOT NULL,                     -- "Botox", "Peeling", ...
  area               TEXT NOT NULL DEFAULT '',          -- zona tratada, texto libre ("Frente y entrecejo")
  angle              TEXT NOT NULL DEFAULT 'frente',    -- frente | perfil-izq | perfil-der | tres-cuartos-izq | tres-cuartos-der | otro
  stage              TEXT NOT NULL DEFAULT 'antes',     -- antes | despues | control
  taken_on           TEXT NOT NULL,                     -- YYYY-MM-DD: cuándo se sacó la foto
  session_on         TEXT NOT NULL,                     -- YYYY-MM-DD: fecha del procedimiento al que pertenece
  note               TEXT NOT NULL DEFAULT '',
  mime               TEXT NOT NULL DEFAULT 'image/jpeg',
  width              INTEGER NOT NULL DEFAULT 0,
  height             INTEGER NOT NULL DEFAULT 0,
  data               BYTEA NOT NULL,
  thumb              BYTEA NOT NULL,
  visible_to_patient BOOLEAN NOT NULL DEFAULT true,
  created_by         TEXT NOT NULL,
  created_at         TEXT NOT NULL,
  deleted_at         TEXT
);
CREATE INDEX IF NOT EXISTS progress_photos_patient ON progress_photos (patient_id, organization_id, treatment, taken_on)
  WHERE deleted_at IS NULL;
ALTER TABLE progress_photos ENABLE ROW LEVEL SECURITY;
