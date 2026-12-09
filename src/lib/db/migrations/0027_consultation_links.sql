-- Para mostrar en la ficha de una visita lo que salió de esa consulta: las órdenes y derivaciones ya
-- guardan `consultation_id`; faltaba en las recetas y en el turno de control que se reserva al firmar.
ALTER TABLE prescription_requests ADD COLUMN IF NOT EXISTS consultation_id TEXT REFERENCES consultations(id);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS source_consultation_id TEXT REFERENCES consultations(id);
CREATE INDEX IF NOT EXISTS appointments_source_consultation
  ON appointments (source_consultation_id) WHERE source_consultation_id IS NOT NULL;
