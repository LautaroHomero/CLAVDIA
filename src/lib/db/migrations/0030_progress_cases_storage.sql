-- Evolución con fotos, fase 1: seguimiento como entidad (`progress_cases`), consentimientos por paciente
-- y almacenamiento de la imagen fuera de la base (bucket privado de Supabase Storage).
-- `data` / `thumb` (BYTEA) quedan nullable hasta que `npm run db:photos-to-storage` suba los bytes
-- existentes y se verifique; recién ahí una migración posterior los quita.

CREATE TABLE IF NOT EXISTS progress_cases (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  patient_id      TEXT NOT NULL REFERENCES patients(id),
  provider_id     TEXT NOT NULL REFERENCES providers(id),
  treatment       TEXT NOT NULL,
  area            TEXT NOT NULL DEFAULT '',
  started_on      TEXT NOT NULL,                       -- YYYY-MM-DD
  status          TEXT NOT NULL DEFAULT 'abierto',     -- abierto | cerrado
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS progress_cases_patient ON progress_cases (patient_id, organization_id, provider_id);
ALTER TABLE progress_cases ENABLE ROW LEVEL SECURITY;

-- Consentimiento para fotografiar. `clinico` es el básico (obligatorio para la primera foto);
-- `compartir_paciente` habilita enlaces / PDF; `marketing` nunca se da por defecto.
CREATE TABLE IF NOT EXISTS photo_consents (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  patient_id      TEXT NOT NULL REFERENCES patients(id),
  scope           TEXT NOT NULL DEFAULT 'clinico',     -- clinico | compartir_paciente | marketing
  given_at        TEXT NOT NULL,
  recorded_by     TEXT NOT NULL,
  revoked_at      TEXT
);
CREATE INDEX IF NOT EXISTS photo_consents_patient ON photo_consents (patient_id, organization_id, scope);
ALTER TABLE photo_consents ENABLE ROW LEVEL SECURITY;

ALTER TABLE progress_photos
  ADD COLUMN IF NOT EXISTS case_id          TEXT REFERENCES progress_cases(id),
  ADD COLUMN IF NOT EXISTS consultation_id  TEXT,
  ADD COLUMN IF NOT EXISTS storage_path     TEXT,       -- {org}/{paciente}/{foto}.jpg en el bucket
  ADD COLUMN IF NOT EXISTS thumb_path       TEXT,       -- {org}/{paciente}/{foto}.thumb.jpg
  ADD COLUMN IF NOT EXISTS sha256           TEXT,
  ADD COLUMN IF NOT EXISTS uploaded_at      TEXT;       -- NULL mientras la subida directa al bucket no se confirmó
ALTER TABLE progress_photos ALTER COLUMN data  DROP NOT NULL;
ALTER TABLE progress_photos ALTER COLUMN thumb DROP NOT NULL;
CREATE INDEX IF NOT EXISTS progress_photos_case ON progress_photos (case_id) WHERE deleted_at IS NULL;

-- Las fotos que ya existen tienen sus bytes en la base: están "subidas".
UPDATE progress_photos SET uploaded_at = created_at WHERE uploaded_at IS NULL AND data IS NOT NULL;

-- Un seguimiento por (consultorio, paciente, profesional, tratamiento).
INSERT INTO progress_cases (id, organization_id, patient_id, provider_id, treatment, area, started_on, status, created_at)
SELECT 'pc_' || substr(md5(organization_id || patient_id || provider_id || lower(treatment)), 1, 10),
       organization_id, patient_id, provider_id,
       min(treatment), COALESCE(NULLIF(min(area), ''), ''), min(taken_on), 'abierto', min(created_at)
FROM progress_photos
WHERE deleted_at IS NULL
GROUP BY organization_id, patient_id, provider_id, lower(treatment)
ON CONFLICT (id) DO NOTHING;

UPDATE progress_photos p SET case_id = c.id
FROM progress_cases c
WHERE p.case_id IS NULL AND p.deleted_at IS NULL
  AND c.organization_id = p.organization_id AND c.patient_id = p.patient_id
  AND c.provider_id = p.provider_id AND lower(c.treatment) = lower(p.treatment);

-- La carga actual exigía tildar el consentimiento: lo registramos para quien ya tiene fotos.
INSERT INTO photo_consents (id, organization_id, patient_id, scope, given_at, recorded_by)
SELECT 'pcn_' || substr(md5(organization_id || patient_id), 1, 10), organization_id, patient_id,
       'clinico', min(created_at), min(created_by)
FROM progress_photos
GROUP BY organization_id, patient_id
ON CONFLICT (id) DO NOTHING;

-- Bucket privado (solo en Supabase; en un Postgres común no existe el esquema `storage`).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('progress-photos', 'progress-photos', false, 3000000, ARRAY['image/jpeg'])
    ON CONFLICT (id) DO UPDATE SET public = false;
  END IF;
END $$;
