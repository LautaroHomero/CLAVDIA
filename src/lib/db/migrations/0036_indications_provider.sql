-- Las indicaciones del paciente se muestran por profesional: el resumen y la receta ahora
-- guardan quién las emitió (las órdenes y derivaciones ya lo tenían).
ALTER TABLE patient_messages ADD COLUMN IF NOT EXISTS provider_id TEXT REFERENCES providers(id);
ALTER TABLE prescription_requests ADD COLUMN IF NOT EXISTS provider_id TEXT REFERENCES providers(id);

-- Histórico: las recetas firmadas desde una consulta heredan su profesional.
UPDATE prescription_requests r SET provider_id = c.provider_id
FROM consultations c WHERE r.consultation_id = c.id AND r.provider_id IS NULL;
