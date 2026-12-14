-- Obras sociales y prepagas como datos, no como texto libre.
--
--  · insurers: catálogo. organization_id NULL = catálogo común (sembrado abajo); con valor = una
--    obra social que cargó ese consultorio y no estaba en el catálogo (solo la ve ese consultorio).
--    `aliases`: otras formas de escribirla, para reconocer lo que ya está cargado como texto.
--  · organization_insurers: con qué obras sociales atiende cada consultorio (lo decide el
--    consultorio). provider_ids vacío = todos sus profesionales; si no, solo esos.
--    copay = copago/coseguro que cobra el consultorio, en pesos enteros (NULL = no hay o no se sabe).
--  · patients.insurer_id / insurance_plan / insurance_member: la cobertura del paciente.
--    patients.coverage sigue siendo el texto que se muestra ("OSDE 310", "Particular").

CREATE TABLE IF NOT EXISTS insurers (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('obra_social', 'prepaga')),
  aliases         TEXT[] NOT NULL DEFAULT '{}',
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS insurers_catalog_name ON insurers (lower(name)) WHERE organization_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS insurers_org_name ON insurers (organization_id, lower(name)) WHERE organization_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS organization_insurers (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  insurer_id      TEXT NOT NULL REFERENCES insurers(id) ON DELETE CASCADE,
  provider_ids    TEXT[] NOT NULL DEFAULT '{}',
  copay           INTEGER CHECK (copay IS NULL OR copay >= 0),
  notes           TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL,
  PRIMARY KEY (organization_id, insurer_id)
);

ALTER TABLE patients ADD COLUMN IF NOT EXISTS insurer_id TEXT REFERENCES insurers(id) ON DELETE SET NULL;
ALTER TABLE patients ADD COLUMN IF NOT EXISTS insurance_plan TEXT NOT NULL DEFAULT '';
ALTER TABLE patients ADD COLUMN IF NOT EXISTS insurance_member TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS patients_insurer ON patients (insurer_id) WHERE insurer_id IS NOT NULL;

ALTER TABLE insurers ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_insurers ENABLE ROW LEVEL SECURITY;

INSERT INTO insurers (id, name, kind, aliases) VALUES
  ('ins_pami',        'PAMI',                       'obra_social', '{"inssjp","pami inssjp"}'),
  ('ins_ioma',        'IOMA',                       'obra_social', '{}'),
  ('ins_osde',        'OSDE',                       'prepaga',     '{}'),
  ('ins_swiss',       'Swiss Medical',              'prepaga',     '{"swiss","smg","swiss medical group"}'),
  ('ins_galeno',      'Galeno',                     'prepaga',     '{}'),
  ('ins_medife',      'Medifé',                     'prepaga',     '{}'),
  ('ins_omint',       'OMINT',                      'prepaga',     '{}'),
  ('ins_sancor',      'Sancor Salud',               'prepaga',     '{"sancor"}'),
  ('ins_accord',      'Accord Salud',               'prepaga',     '{"accord"}'),
  ('ins_prevencion',  'Prevención Salud',           'prepaga',     '{"prevencion"}'),
  ('ins_federada',    'Federada Salud',             'prepaga',     '{"federada"}'),
  ('ins_avalian',     'Avalian',                    'prepaga',     '{"aca salud"}'),
  ('ins_italiano',    'Plan de Salud Hospital Italiano', 'prepaga', '{"hospital italiano","italiano","plan de salud del hospital italiano"}'),
  ('ins_aleman',      'Plan Médico Hospital Alemán', 'prepaga',    '{"hospital aleman","aleman"}'),
  ('ins_britanico',   'Hospital Británico',         'prepaga',     '{"britanico","plan de salud hospital britanico"}'),
  ('ins_medicus',     'Medicus',                    'prepaga',     '{}'),
  ('ins_jerarquicos', 'Jerárquicos Salud',          'prepaga',     '{"jerarquicos"}'),
  ('ins_osecac',      'OSECAC',                     'obra_social', '{}'),
  ('ins_osprera',     'OSPRERA',                    'obra_social', '{}'),
  ('ins_up',          'Unión Personal',             'obra_social', '{"union personal","osup"}'),
  ('ins_osdepym',     'OSDEPYM',                    'obra_social', '{}'),
  ('ins_ospe',        'OSPE',                       'obra_social', '{}'),
  ('ins_ospedyc',     'OSPEDYC',                    'obra_social', '{}'),
  ('ins_iosfa',       'IOSFA',                      'obra_social', '{}'),
  ('ins_ospjn',       'OSPJN',                      'obra_social', '{"obra social del poder judicial"}'),
  ('ins_obsba',       'ObSBA',                      'obra_social', '{"obsba"}'),
  ('ins_osmata',      'OSMATA',                     'obra_social', '{"smata"}'),
  ('ins_ospecon',     'OSPECON',                    'obra_social', '{"uocra"}'),
  ('ins_osuthgra',    'OSUTHGRA',                   'obra_social', '{}'),
  ('ins_dosuba',      'DOSUBA',                     'obra_social', '{}'),
  ('ins_osplad',      'OSPLAD',                     'obra_social', '{}'),
  ('ins_ospia',       'OSPIA',                      'obra_social', '{}'),
  ('ins_osseg',       'OSSEG',                      'obra_social', '{}'),
  ('ins_ospaca',      'OSPACA',                     'obra_social', '{}'),
  ('ins_ospoce',      'OSPOCE',                     'obra_social', '{}'),
  ('ins_apross',      'APROSS',                     'obra_social', '{}'),
  ('ins_iapos',       'IAPOS',                      'obra_social', '{}'),
  ('ins_osep',        'OSEP',                       'obra_social', '{}'),
  ('ins_oser',        'OSER',                       'obra_social', '{"iosper"}'),
  ('ins_ipross',      'IPROSS',                     'obra_social', '{}'),
  ('ins_issn',        'ISSN',                       'obra_social', '{}'),
  ('ins_ipsst',       'Subsidio de Salud Tucumán',  'obra_social', '{"subsidio de salud"}'),
  ('ins_incluir',     'Incluir Salud',              'obra_social', '{"profe","incluir"}')
ON CONFLICT (id) DO NOTHING;

-- Reconoce lo ya cargado como texto: "OSDE 310" → OSDE (plan 310), "swiss" → Swiss Medical.
-- Compara sin mayúsculas ni tildes; el nombre o un alias tiene que ser todo el texto o su comienzo
-- seguido de un espacio. Lo que no coincide queda como estaba (texto libre, sin obra social).
WITH norm_patients AS (
  SELECT id, trim(coverage) AS raw,
         translate(lower(trim(coverage)), 'áéíóúü', 'aeiouu') AS t
  FROM patients
  WHERE insurer_id IS NULL AND trim(coverage) <> ''
),
keys AS (
  SELECT i.id AS insurer_id, translate(lower(k), 'áéíóúü', 'aeiouu') AS k
  FROM insurers i, unnest(array_append(i.aliases, i.name)) AS k
  WHERE i.organization_id IS NULL
),
best AS (
  SELECT DISTINCT ON (p.id) p.id, k.insurer_id, trim(substr(p.raw, length(k.k) + 1)) AS rest
  FROM norm_patients p
  JOIN keys k ON p.t = k.k OR p.t LIKE k.k || ' %'
  ORDER BY p.id, length(k.k) DESC
)
UPDATE patients SET
  insurer_id = best.insurer_id,
  insurance_plan = CASE WHEN patients.insurance_plan = '' THEN best.rest ELSE patients.insurance_plan END
FROM best
WHERE patients.id = best.id;
