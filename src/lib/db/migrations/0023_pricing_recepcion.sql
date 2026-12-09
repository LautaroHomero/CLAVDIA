-- Recepción carga precios, ventas sueltas y corrige cobros por defecto. El admin puede sacarlo
-- desde Precios → Permisos. Solo se toca a los consultorios que nunca lo configuraron.
ALTER TABLE organizations ALTER COLUMN pricing_roles SET DEFAULT '["recepcion"]';
UPDATE organizations SET pricing_roles = '["recepcion"]' WHERE pricing_roles = '[]';
