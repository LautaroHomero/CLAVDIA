-- Catálogo de prácticas reservables. Se reutiliza price_list_items (kind consulta | tratamiento).
--  · duration_minutes: cuánto dura la práctica. NULL = un slot (lo que se hacía hasta ahora).
--    Si dura más que un slot, la reserva toma slots contiguos del profesional en una transacción.
--  · patient_bookable: si el paciente puede elegirla solo (la política de la clínica sigue mandando,
--    ver 0011). Las que ya existen siguen siendo reservables.
--  · appointments.item_id: la práctica elegida. NULL = turno histórico o motivo libre.
-- Ver docs/system-design.md §12.

ALTER TABLE price_list_items
  ADD COLUMN IF NOT EXISTS duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes > 0);
ALTER TABLE price_list_items ADD COLUMN IF NOT EXISTS patient_bookable BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS item_id TEXT REFERENCES price_list_items(id);
CREATE INDEX IF NOT EXISTS appointments_item ON appointments (item_id) WHERE item_id IS NOT NULL;
