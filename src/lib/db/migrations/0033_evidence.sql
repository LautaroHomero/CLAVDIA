-- Base de evidencia médica curada (fase 0: dermatología). Es GLOBAL, no por consultorio (como `medications`):
-- las guías no pertenecen a una organización. Cada fuente la carga y la avala un/a referente clínico
-- (`reviewed_by`); sin aval no se ingesta (scripts/evidence-ingest.mts). Cada fragmento es UNA recomendación,
-- resumida en español con palabras propias (no texto completo: ver licencias) y con su ubicación en la fuente.
-- La búsqueda es texto completo de Postgres (`tsv`); los vectores se evalúan recién si el set de casos lo pide.
CREATE TABLE IF NOT EXISTS evidence_sources (
  id            TEXT PRIMARY KEY,                      -- slug estable: "aad-acne-2024"
  specialty     TEXT NOT NULL,                         -- clave normalizada: "dermatologia"
  title         TEXT NOT NULL,
  publisher     TEXT NOT NULL,                         -- "AAD", "NICE", "Cochrane Skin", "SAD"...
  kind          TEXT NOT NULL CHECK (kind IN ('guia_local', 'guia_internacional', 'revision_sistematica', 'consenso', 'regulatorio')),
  url           TEXT NOT NULL DEFAULT '',
  published_on  TEXT NOT NULL,                         -- YYYY-MM-DD
  version       TEXT NOT NULL DEFAULT '',
  country       TEXT NOT NULL DEFAULT '',              -- aplicabilidad: "AR", "US", "UK", "global"
  license_note  TEXT NOT NULL DEFAULT '',              -- qué se puede reproducir y bajo qué condiciones
  reviewed_by   TEXT NOT NULL,                         -- referente clínico que avaló la carga
  reviewed_on   TEXT NOT NULL,                         -- YYYY-MM-DD
  review_due_on TEXT NOT NULL,                         -- YYYY-MM-DD: pasada esta fecha se marca "revisión vencida"
  superseded_by TEXT REFERENCES evidence_sources(id),  -- una guía nueva desplaza a la vieja
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS evidence_sources_specialty ON evidence_sources (specialty) WHERE active AND superseded_by IS NULL;

CREATE TABLE IF NOT EXISTS evidence_chunks (
  id             TEXT PRIMARY KEY,                     -- "<source_id>-001"
  source_id      TEXT NOT NULL REFERENCES evidence_sources(id) ON DELETE CASCADE,
  specialty      TEXT NOT NULL,                        -- copia de la fuente, para filtrar sin join
  topic          TEXT NOT NULL,                        -- "Acné · evaluación inicial"
  recommendation TEXT NOT NULL,                        -- una recomendación, en español, resumida
  grade          TEXT NOT NULL DEFAULT '',             -- nivel de evidencia / fuerza, como lo da la fuente ("A", "GRADE alta"...)
  locator        TEXT NOT NULL DEFAULT '',             -- sección o página dentro de la fuente
  tsv            TSVECTOR GENERATED ALWAYS AS (to_tsvector('spanish', topic || ' ' || recommendation)) STORED,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS evidence_chunks_tsv ON evidence_chunks USING GIN (tsv);
CREATE INDEX IF NOT EXISTS evidence_chunks_specialty ON evidence_chunks (specialty);

ALTER TABLE evidence_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_chunks ENABLE ROW LEVEL SECURITY;
