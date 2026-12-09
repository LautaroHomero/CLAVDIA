-- "Estoy en camino": el paciente avisa desde la app el día del turno. No cambia el estado del turno
-- (la llegada la sigue marcando recepción con `arrived_at`); solo se muestra en "Hoy".
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS on_the_way_at TEXT;
