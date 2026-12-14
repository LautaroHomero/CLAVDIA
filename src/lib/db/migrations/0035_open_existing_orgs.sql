-- Abre la reserva por pacientes en los consultorios que la tenían cerrada.
-- Los overrides por profesional (provider_settings.patient_booking) no se tocan:
-- un profesional que la restringió a propósito sigue restringido.
UPDATE organizations SET patient_booking = 'open' WHERE patient_booking <> 'open';
