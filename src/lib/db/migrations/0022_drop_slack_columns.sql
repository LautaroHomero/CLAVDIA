-- Se sacó la integración con Slack: el human-in-the-loop se resuelve solo desde el panel.
-- Estas columnas guardaban la referencia al mensaje de Slack y ya nadie las lee ni las escribe.
ALTER TABLE pending_requests DROP COLUMN IF EXISTS slack_channel;
ALTER TABLE pending_requests DROP COLUMN IF EXISTS slack_ts;
