-- Aviso extra el mismo día para quien suele faltar y no confirmó (idempotente por turno).
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS nudge_sent_at TEXT;
