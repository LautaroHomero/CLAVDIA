-- El paciente decide, consultorio por consultorio, si ese consultorio puede ver su historia clínica
-- de OTROS consultorios (notas firmadas). Por defecto no: cada consultorio ve solo lo suyo, como
-- hasta ahora. La ficha base (alergias, antecedentes, medicación) sigue siendo una sola.
ALTER TABLE patient_organizations ADD COLUMN IF NOT EXISTS share_history BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE patient_organizations ADD COLUMN IF NOT EXISTS share_history_changed_at TEXT;
