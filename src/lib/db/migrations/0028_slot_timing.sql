-- Duración del turno y descanso entre turnos, por profesional. Cada slot guarda los suyos porque
-- los ya tomados conservan la medida con la que se dieron.
ALTER TABLE providers ADD COLUMN IF NOT EXISTS slot_minutes INTEGER NOT NULL DEFAULT 30 CHECK (slot_minutes BETWEEN 10 AND 240);
ALTER TABLE providers ADD COLUMN IF NOT EXISTS break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes BETWEEN 0 AND 60);
ALTER TABLE slots ADD COLUMN IF NOT EXISTS break_minutes INTEGER NOT NULL DEFAULT 0;
