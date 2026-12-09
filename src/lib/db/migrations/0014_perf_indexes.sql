-- Índices para las consultas calientes (agenda, turnos del día, fichas) y las
-- claves foráneas que Supabase marcaba sin cubrir. Todos IF NOT EXISTS.

-- Turnos: por profesional / consultorio y por día (`start` es texto ISO: substr(start,1,10) = fecha).
CREATE INDEX IF NOT EXISTS appointments_provider_start ON appointments (provider_id, start);
CREATE INDEX IF NOT EXISTS appointments_org_start ON appointments (organization_id, start);
CREATE INDEX IF NOT EXISTS appointments_org_day ON appointments (organization_id, (substr(start, 1, 10)));
CREATE INDEX IF NOT EXISTS appointments_provider_day ON appointments (provider_id, (substr(start, 1, 10)));
CREATE INDEX IF NOT EXISTS appointments_patient ON appointments (patient_id, start);

CREATE INDEX IF NOT EXISTS slots_provider_start ON slots (provider_id, start);
CREATE INDEX IF NOT EXISTS slots_org ON slots (organization_id);

-- Claves foráneas de uso frecuente.
CREATE INDEX IF NOT EXISTS users_patient ON users (patient_id) WHERE patient_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS memberships_org ON memberships (organization_id);
CREATE INDEX IF NOT EXISTS patient_orgs_org ON patient_organizations (organization_id);
CREATE INDEX IF NOT EXISTS providers_org ON providers (organization_id);
CREATE INDEX IF NOT EXISTS medications_patient ON medications (patient_id);
CREATE INDEX IF NOT EXISTS consultations_appointment ON consultations (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS invoices_patient ON invoices (patient_id);
CREATE INDEX IF NOT EXISTS lab_results_patient ON lab_results (patient_id);
CREATE INDEX IF NOT EXISTS prescription_requests_patient ON prescription_requests (patient_id);
CREATE INDEX IF NOT EXISTS patient_messages_patient ON patient_messages (patient_id);
CREATE INDEX IF NOT EXISTS patient_notices_patient ON patient_notices (patient_id);
CREATE INDEX IF NOT EXISTS change_requests_patient ON appointment_change_requests (patient_id);
CREATE INDEX IF NOT EXISTS sales_patient ON sales (patient_id);
CREATE INDEX IF NOT EXISTS pending_requests_org ON pending_requests (organization_id);
