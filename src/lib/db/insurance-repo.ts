import { randomUUID } from "node:crypto";
import { realNowIso } from "@/lib/domain/clock";
import { getSql } from "./connection";

/**
 * Obras sociales y prepagas: catálogo, con cuáles atiende cada consultorio y la cobertura del
 * paciente. Autorización y reglas: `src/lib/domain/insurance.ts`. Lo del consultorio filtra
 * siempre por `organization_id`. Importes en pesos enteros.
 */

type Row = Record<string, unknown>;

export type InsurerKind = "obra_social" | "prepaga";

export interface Insurer {
  id: string;
  name: string;
  kind: InsurerKind;
  aliases: string[];
  /** null = catálogo común; con valor = la cargó ese consultorio. */
  organizationId: string | null;
}

export interface OrgInsurer {
  insurerId: string;
  name: string;
  kind: InsurerKind;
  /** Vacío = todos los profesionales del consultorio. */
  providerIds: string[];
  copay: number | null;
  notes: string;
}

export interface CoverageUsage {
  insurerId: string | null;
  /** Nombre del catálogo, o el texto tal como está cargado si no se reconoce. */
  name: string;
  patients: number;
}

const toInsurer = (r: Row): Insurer => ({
  id: r.id as string,
  name: r.name as string,
  kind: r.kind as InsurerKind,
  aliases: (r.aliases as string[] | null) ?? [],
  organizationId: (r.organization_id as string | null) ?? null,
});

const toOrgInsurer = (r: Row): OrgInsurer => ({
  insurerId: r.insurer_id as string,
  name: r.name as string,
  kind: r.kind as InsurerKind,
  providerIds: (r.provider_ids as string[] | null) ?? [],
  copay: r.copay === null || r.copay === undefined ? null : Number(r.copay),
  notes: (r.notes as string) ?? "",
});

/** Catálogo común + las que cargó el consultorio (si se pasa). */
export async function listInsurers(orgId?: string): Promise<Insurer[]> {
  const rows = (await getSql()`
    SELECT * FROM insurers
    WHERE organization_id IS NULL OR organization_id = ${orgId ?? null}
    ORDER BY lower(name)`) as unknown as Row[];
  return rows.map(toInsurer);
}

export async function getInsurer(id: string): Promise<Insurer | undefined> {
  const [r] = (await getSql()`SELECT * FROM insurers WHERE id = ${id}`) as unknown as Row[];
  return r ? toInsurer(r) : undefined;
}

/** Una obra social que el consultorio usa y no está en el catálogo: solo la ve ese consultorio. */
export async function createOrgInsurer(orgId: string, name: string, kind: InsurerKind): Promise<Insurer> {
  const id = `ins_${randomUUID().slice(0, 8)}`;
  await getSql()`
    INSERT INTO insurers (id, name, kind, organization_id) VALUES (${id}, ${name}, ${kind}, ${orgId})`;
  return (await getInsurer(id))!;
}

export async function listOrgInsurers(orgId: string): Promise<OrgInsurer[]> {
  const rows = (await getSql()`
    SELECT oi.*, i.name, i.kind
    FROM organization_insurers oi JOIN insurers i ON i.id = oi.insurer_id
    WHERE oi.organization_id = ${orgId}
    ORDER BY lower(i.name)`) as unknown as Row[];
  return rows.map(toOrgInsurer);
}

export async function upsertOrgInsurer(
  orgId: string,
  v: { insurerId: string; providerIds: string[]; copay: number | null; notes: string },
): Promise<void> {
  await getSql()`
    INSERT INTO organization_insurers (organization_id, insurer_id, provider_ids, copay, notes, created_at)
    VALUES (${orgId}, ${v.insurerId}, ${v.providerIds}, ${v.copay}, ${v.notes}, ${realNowIso()})
    ON CONFLICT (organization_id, insurer_id) DO UPDATE SET
      provider_ids = EXCLUDED.provider_ids, copay = EXCLUDED.copay, notes = EXCLUDED.notes`;
}

export async function deleteOrgInsurer(orgId: string, insurerId: string): Promise<boolean> {
  const rows = await getSql()`
    DELETE FROM organization_insurers WHERE organization_id = ${orgId} AND insurer_id = ${insurerId} RETURNING insurer_id`;
  return rows.length > 0;
}

/**
 * Con qué cobertura vienen los pacientes de este consultorio: por obra social reconocida, y el
 * texto tal cual para lo que no se reconoce. "Particular" y vacío quedan afuera.
 */
export async function coverageUsage(orgId: string): Promise<CoverageUsage[]> {
  const rows = (await getSql()`
    SELECT p.insurer_id, COALESCE(i.name, trim(p.coverage)) AS name, count(*)::int AS patients
    FROM patient_organizations po
    JOIN patients p ON p.id = po.patient_id
    LEFT JOIN insurers i ON i.id = p.insurer_id
    WHERE po.organization_id = ${orgId}
      AND (p.insurer_id IS NOT NULL OR (trim(p.coverage) <> '' AND lower(trim(p.coverage)) NOT IN ('particular', 'sin cobertura', 'ninguna', '-')))
    GROUP BY p.insurer_id, COALESCE(i.name, trim(p.coverage))
    ORDER BY patients DESC, name`) as unknown as Row[];
  return rows.map((r) => ({
    insurerId: (r.insurer_id as string | null) ?? null,
    name: r.name as string,
    patients: Number(r.patients),
  }));
}

export async function setPatientInsurance(
  patientId: string,
  v: { insurerId: string | null; plan: string; member: string },
): Promise<void> {
  await getSql()`
    UPDATE patients SET insurer_id = ${v.insurerId}, insurance_plan = ${v.plan}, insurance_member = ${v.member}
    WHERE id = ${patientId}`;
}
