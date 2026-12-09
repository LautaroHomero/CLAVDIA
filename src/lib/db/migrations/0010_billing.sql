-- Precios y finanzas del consultorio. Ver src/lib/domain/billing.ts.
--  · price_list_items: catálogo de precios (consulta | tratamiento | producto). Sin `provider_id`
--                      es el precio general del consultorio; con `provider_id` es el de ese
--                      profesional y prevalece sobre el general. Un `producto` puede apuntar a
--                      un producto del stock (vender descuenta stock).
--  · price_history:    cada cambio de importe (lo cobrado en su momento no se reescribe).
--  · sales:            ventas sueltas (productos, tratamientos). Las atenciones siguen saliendo
--                      de appointments.price al cerrar el turno.

CREATE TABLE IF NOT EXISTS price_list_items (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  kind            TEXT NOT NULL,                 -- consulta | tratamiento | producto
  name            TEXT NOT NULL,
  amount          INTEGER NOT NULL CHECK (amount >= 0),
  provider_id     TEXT REFERENCES providers(id),
  stock_item_id   TEXT REFERENCES stock_items(id),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS price_list_items_unique
  ON price_list_items (organization_id, lower(name), COALESCE(provider_id, ''));
CREATE INDEX IF NOT EXISTS price_list_items_org ON price_list_items (organization_id, kind, active);

CREATE TABLE IF NOT EXISTS price_history (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  item_id         TEXT NOT NULL REFERENCES price_list_items(id),
  old_amount      INTEGER,                       -- NULL en el alta
  new_amount      INTEGER NOT NULL,
  changed_by      TEXT NOT NULL,
  changed_by_name TEXT NOT NULL,
  source          TEXT NOT NULL DEFAULT 'manual', -- manual | agent
  changed_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS price_history_item ON price_history (item_id, changed_at);

CREATE TABLE IF NOT EXISTS sales (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  item_id         TEXT REFERENCES price_list_items(id),
  item_name       TEXT NOT NULL,                 -- copia al momento de la venta
  kind            TEXT NOT NULL,
  quantity        INTEGER NOT NULL CHECK (quantity > 0),
  unit_price      INTEGER NOT NULL,              -- importe vigente al vender
  total           INTEGER NOT NULL,
  provider_id     TEXT REFERENCES providers(id),
  patient_id      TEXT REFERENCES patients(id),
  note            TEXT NOT NULL DEFAULT '',
  status          TEXT NOT NULL DEFAULT 'paid',  -- paid | voided
  created_by      TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  source          TEXT NOT NULL DEFAULT 'manual',
  created_at      TEXT NOT NULL,
  voided_at       TEXT,
  voided_by       TEXT,
  void_reason     TEXT
);
CREATE INDEX IF NOT EXISTS sales_org_date ON sales (organization_id, created_at);

-- Una venta de producto descuenta stock: el movimiento queda atado a la venta para poder revertirlo.
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS sale_id TEXT REFERENCES sales(id);

-- Además del admin (que siempre puede), qué roles pueden cambiar precios y anular ventas.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS pricing_roles TEXT NOT NULL DEFAULT '[]';

-- Pasa a la lista nueva lo que ya existía (consulta estándar y prácticas por profesional).
-- Las tablas viejas quedan como respaldo; `priceForReason` consulta primero el catálogo.
INSERT INTO price_list_items (id, organization_id, kind, name, amount, provider_id, created_at)
SELECT 'pli_' || substr(md5(p.id || 'consulta'), 1, 8), p.organization_id, 'consulta', 'Consulta', p.default_fee, p.id, to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS')
FROM providers p
WHERE p.default_fee > 0
ON CONFLICT DO NOTHING;

INSERT INTO price_list_items (id, organization_id, kind, name, amount, provider_id, created_at)
SELECT 'pli_' || substr(md5(pp.id), 1, 8), pp.organization_id, 'tratamiento', pp.label, pp.amount, pp.provider_id, to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS')
FROM provider_prices pp
ON CONFLICT DO NOTHING;
