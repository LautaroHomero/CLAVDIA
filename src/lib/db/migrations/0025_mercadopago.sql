-- Cobros online con Mercado Pago (modelo marketplace): cada consultorio conecta SU cuenta por OAuth y
-- cobra a su nombre; Klavdia nunca tiene la plata. Ver src/lib/domain/payments.ts.
--  · payment_accounts: la cuenta conectada de cada consultorio (tokens cifrados con crypto/field).
--  · payment_intents:  un link de pago (preferencia de Checkout Pro). Al aprobarse, el webhook crea el
--                      cobro (charges) y guarda su id: un intento se cobra una sola vez.
--  · organizations.deposit_*: seña online que pide el consultorio cuando el paciente reserva solo.
--  · appointments.payment_hold_until: turno retenido esperando la seña; si vence sin pago, se libera.

CREATE TABLE IF NOT EXISTS payment_accounts (
  organization_id   TEXT PRIMARY KEY REFERENCES organizations(id),
  provider          TEXT NOT NULL DEFAULT 'mercadopago',
  mp_user_id        TEXT NOT NULL,
  access_token_enc  TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  public_key        TEXT,
  live_mode         BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at        TEXT NOT NULL,              -- ISO UTC
  connected_by      TEXT NOT NULL,
  connected_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_intents (
  id               TEXT PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organizations(id),
  kind             TEXT NOT NULL CHECK (kind IN ('cobro', 'seña')),
  appointment_id   TEXT REFERENCES appointments(id),
  patient_id       TEXT REFERENCES patients(id),
  provider_id      TEXT REFERENCES providers(id),
  amount           INTEGER NOT NULL CHECK (amount > 0),
  lines            TEXT NOT NULL,               -- JSON de los renglones a cobrar (mismo formato que charges)
  title            TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'cancelled', 'expired')),
  mp_preference_id TEXT,
  pay_url          TEXT,
  mp_payment_id    TEXT,
  charge_id        TEXT REFERENCES charges(id),
  expires_at       TEXT NOT NULL,               -- hora local del consultorio, como el resto
  created_by       TEXT NOT NULL,
  created_by_name  TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  paid_at          TEXT
);
CREATE INDEX IF NOT EXISTS payment_intents_org ON payment_intents (organization_id, status, created_at);
CREATE INDEX IF NOT EXISTS payment_intents_appointment ON payment_intents (appointment_id) WHERE appointment_id IS NOT NULL;

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS deposit_mode  TEXT NOT NULL DEFAULT 'off';    -- off | required
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS deposit_type  TEXT NOT NULL DEFAULT 'percent'; -- percent | fixed
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS deposit_value INTEGER NOT NULL DEFAULT 0;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS payment_hold_until TEXT;
CREATE INDEX IF NOT EXISTS appointments_hold ON appointments (payment_hold_until) WHERE payment_hold_until IS NOT NULL;
