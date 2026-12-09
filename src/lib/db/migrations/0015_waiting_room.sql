-- Sala de espera: cuándo llegó el paciente al consultorio (lo marca recepción).
-- El turno sigue "scheduled" hasta que pasa a consulta; con `arrived_at` está "en sala de espera".
-- Además el estado "left" (se fue sin ser atendido) es nuevo y terminal, como "no-show".
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS arrived_at TEXT;
