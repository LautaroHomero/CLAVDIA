-- Registro de auditoría: quién vio o modificó qué dato sensible, y los eventos de acceso.
-- Solo se inserta desde el servidor; nunca se edita ni se borra desde la app.
CREATE TABLE IF NOT EXISTS audit_log (
  id              BIGSERIAL PRIMARY KEY,
  at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id         TEXT,                 -- null si el intento no identificó a nadie
  role            TEXT,
  organization_id TEXT,
  action          TEXT NOT NULL,        -- p.ej. patient.read, consultation.sign, auth.login_failed
  resource_type   TEXT,
  resource_id     TEXT,
  patient_id      TEXT,                 -- paciente afectado, para "quién vio mi ficha"
  ip              TEXT,
  detail          TEXT
);
CREATE INDEX IF NOT EXISTS audit_log_patient ON audit_log (patient_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_log_user ON audit_log (user_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_log_action ON audit_log (action, at DESC);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
-- `anon`/`authenticated` existen solo en Supabase (ver 0012).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE audit_log FROM anon, authenticated;
  END IF;
END $$;
