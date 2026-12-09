-- Una aprobación queda atada a QUÉ se aprobó (el paciente de la receta, la factura del reembolso).
-- Sin esto, una aprobación válida para un paciente se podía gastar en otro. La chequea el servidor
-- en consumeApproval; NULL = pedido viejo o sin sujeto (no sirve para acciones que lo exigen).
ALTER TABLE pending_requests ADD COLUMN IF NOT EXISTS subject_id TEXT;
