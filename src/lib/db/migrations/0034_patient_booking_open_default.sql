-- Reserva abierta por defecto: cualquier paciente puede sacar turno en cualquier consultorio nuevo.
-- Cerrarla pasa a ser la excepción (el consultorio o el profesional la apagan a propósito).
-- Los consultorios que ya existen conservan lo que tenían: no se cambia ningún valor, solo el default.
ALTER TABLE organizations ALTER COLUMN patient_booking SET DEFAULT 'open';
