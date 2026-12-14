-- Gastos del consultorio: lo que sale (alquiler, insumos, sueldos, servicios, impuestos...).
-- Con los cobros (0024) da el resultado: ingresos − gastos. Ver src/lib/domain/expenses.ts.
--  · date: el día del gasto (AAAA-MM-DD), que puede no ser el día en que se carga.
--  · Un gasto no se borra: se anula con motivo, igual que un cobro.
--  · provider_id: opcional, si el gasto es de un profesional (p. ej. su matrícula o sus insumos).

CREATE TABLE IF NOT EXISTS expenses (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  date            TEXT NOT NULL,
  category        TEXT NOT NULL CHECK (category IN
                    ('alquiler', 'sueldos', 'honorarios', 'insumos', 'servicios', 'impuestos', 'mantenimiento', 'equipamiento', 'publicidad', 'otros')),
  description     TEXT NOT NULL DEFAULT '',
  amount          INTEGER NOT NULL CHECK (amount > 0),
  method          TEXT NOT NULL CHECK (method IN ('efectivo', 'transferencia', 'tarjeta', 'mercadopago', 'otro')),
  provider_id     TEXT REFERENCES providers(id),
  status          TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'voided')),
  created_by      TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  voided_at       TEXT,
  voided_by       TEXT,
  void_reason     TEXT
);
CREATE INDEX IF NOT EXISTS expenses_org_date ON expenses (organization_id, date);

ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
