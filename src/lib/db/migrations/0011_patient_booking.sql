-- Reserva de turnos por pacientes: opcional por consultorio.
--  · organizations.patient_booking: 'off' (solo secretaría/profesional reservan) | 'open' (el
--    paciente reserva directo). Las clínicas nuevas nacen en 'off' (fail-closed).
--  · provider_settings.patient_booking: override por profesional. NULL = hereda de la clínica.
--    Solo puede restringir: con la clínica en 'off' un override 'open' no abre nada.
-- Ver docs/system-design.md §12 y src/lib/domain/booking-policy.ts.

-- Las clínicas que ya existen venían permitiendo reserva del paciente: se conserva ese
-- comportamiento (DEFAULT 'open' al agregar la columna) y recién después el default pasa a 'off'.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS patient_booking TEXT NOT NULL DEFAULT 'open';
ALTER TABLE organizations ALTER COLUMN patient_booking SET DEFAULT 'off';

ALTER TABLE provider_settings ADD COLUMN IF NOT EXISTS patient_booking TEXT;

-- Antes `who_can_change = 'staff_only'` también ocultaba los horarios al paciente: se traslada.
UPDATE provider_settings SET patient_booking = 'off'
WHERE who_can_change = 'staff_only' AND patient_booking IS NULL;
