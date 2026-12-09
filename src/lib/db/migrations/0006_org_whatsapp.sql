-- Número de WhatsApp propio de cada consultorio (E.164, ej. '+5491155551234').
-- Es el remitente de los avisos a pacientes de ESE consultorio; vacío = ese
-- consultorio no usa WhatsApp y sus avisos salen por email. Ver src/lib/notify.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS whatsapp_from TEXT NOT NULL DEFAULT '';
