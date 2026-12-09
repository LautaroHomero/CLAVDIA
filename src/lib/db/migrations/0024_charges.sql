-- Cobros: única fuente de ingresos del consultorio. Ver src/lib/domain/charges.ts.
--  · charges:      un cobro (seña o cobro). Opcionalmente atado a un paciente, un profesional y un
--                  turno; un turno puede tener varios (seña + saldo). Ingreso = cobro no anulado.
--  · charge_items: renglones. Guardan el precio de lista del momento y el importe final que definió
--                  quien cobró (puede ser distinto, incluso 0).
-- appointments.price queda como precio esperado (para precargar el cobro), no como ingreso.
-- `sales` queda solo como respaldo: sus filas se copian acá y el código ya no la usa.

CREATE TABLE IF NOT EXISTS charges (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  kind            TEXT NOT NULL DEFAULT 'cobro' CHECK (kind IN ('cobro', 'seña')),
  appointment_id  TEXT REFERENCES appointments(id),
  patient_id      TEXT REFERENCES patients(id),
  provider_id     TEXT REFERENCES providers(id),
  total           INTEGER NOT NULL CHECK (total >= 0),
  method          TEXT NOT NULL CHECK (method IN ('efectivo', 'transferencia', 'tarjeta', 'mercadopago', 'otro')),
  note            TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'voided')),
  created_by      TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  source          TEXT NOT NULL DEFAULT 'manual',
  created_at      TEXT NOT NULL,
  voided_at       TEXT,
  voided_by       TEXT,
  void_reason     TEXT
);
CREATE INDEX IF NOT EXISTS charges_org_date ON charges (organization_id, created_at);
CREATE INDEX IF NOT EXISTS charges_appointment ON charges (appointment_id) WHERE appointment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS charge_items (
  id         TEXT PRIMARY KEY,
  charge_id  TEXT NOT NULL REFERENCES charges(id),
  item_id    TEXT REFERENCES price_list_items(id),
  name       TEXT NOT NULL,                       -- copia al momento del cobro
  kind       TEXT NOT NULL CHECK (kind IN ('consulta', 'tratamiento', 'producto', 'otro')),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  list_price INTEGER,                             -- precio de lista unitario; NULL si no es del catálogo
  amount     INTEGER NOT NULL CHECK (amount >= 0) -- importe final del renglón (ya multiplicado)
);
CREATE INDEX IF NOT EXISTS charge_items_charge ON charge_items (charge_id);

ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS charge_id TEXT REFERENCES charges(id);

-- Ventas existentes → cobros de un renglón (mismo id con otro prefijo, para poder rastrearlas).
INSERT INTO charges (id, organization_id, kind, patient_id, provider_id, total, method, note, status,
                     created_by, created_by_name, source, created_at, voided_at, voided_by, void_reason)
SELECT 'chg_' || substr(s.id, 5), s.organization_id, 'cobro', s.patient_id, s.provider_id, s.total, 'otro', s.note, s.status,
       s.created_by, s.created_by_name, s.source, s.created_at, s.voided_at, s.voided_by, s.void_reason
FROM sales s
ON CONFLICT (id) DO NOTHING;

INSERT INTO charge_items (id, charge_id, item_id, name, kind, quantity, list_price, amount)
SELECT 'chi_' || substr(s.id, 5), 'chg_' || substr(s.id, 5), s.item_id, s.item_name, s.kind, s.quantity, s.unit_price, s.total
FROM sales s
ON CONFLICT (id) DO NOTHING;

UPDATE stock_movements SET charge_id = 'chg_' || substr(sale_id, 5) WHERE sale_id IS NOT NULL AND charge_id IS NULL;

-- Atenciones ya cerradas con precio: antes contaban como ingreso solas. Se pasan a cobros para no
-- perder el historial de caja (medio de pago desconocido → 'otro').
INSERT INTO charges (id, organization_id, kind, appointment_id, patient_id, provider_id, total, method, note,
                     created_by, created_by_name, source, created_at)
SELECT 'chg_apt_' || a.id, a.organization_id, 'cobro', a.id, a.patient_id, a.provider_id, a.price, 'otro',
       'Migrado: atención cerrada antes de los cobros', 'system', 'Sistema', 'manual', a.start
FROM appointments a
WHERE a.status = 'completed' AND a.price > 0
ON CONFLICT (id) DO NOTHING;

INSERT INTO charge_items (id, charge_id, item_id, name, kind, quantity, list_price, amount)
SELECT 'chi_apt_' || a.id, 'chg_apt_' || a.id, a.item_id, a.reason,
       COALESCE((SELECT i.kind FROM price_list_items i WHERE i.id = a.item_id), 'consulta'), 1, a.price, a.price
FROM appointments a
WHERE a.status = 'completed' AND a.price > 0
ON CONFLICT (id) DO NOTHING;
