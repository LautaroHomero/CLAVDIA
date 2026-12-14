-- "Precios" era el nombre de una columna, no de lo que hay adentro: la tabla guarda el catálogo de
-- lo que vende un consultorio (consultas, prácticas y productos), cada ítem con su precio y duración.
-- Solo renombra: no cambia datos ni relaciones (las FK siguen apuntando a la misma tabla).
--  · price_list_items  → catalog_items
--  · organizations.pricing_roles → catalog_roles (quién, además del admin, edita el catálogo y anula cobros)
-- `price_history` (historial de importes) y `provider_prices` (respaldo previo a 0010) no se tocan.
ALTER TABLE price_list_items RENAME TO catalog_items;
ALTER INDEX IF EXISTS price_list_items_pkey RENAME TO catalog_items_pkey;
ALTER INDEX IF EXISTS price_list_items_unique RENAME TO catalog_items_unique;
ALTER INDEX IF EXISTS price_list_items_org RENAME TO catalog_items_org;
ALTER TABLE organizations RENAME COLUMN pricing_roles TO catalog_roles;
