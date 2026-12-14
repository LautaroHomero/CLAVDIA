import { randomUUID } from "node:crypto";
import { encryptField } from "@/lib/crypto/field";
import { realNowIso } from "@/lib/domain/clock";
import { getSql, type Sql } from "./connection";

/**
 * Acceso a datos de las importaciones de pacientes. Validación y reglas de negocio:
 * `src/lib/domain/patient-import.ts`. Las fichas (`patients`) son globales; lo que
 * pertenece a un consultorio es el vínculo `patient_organizations`.
 */

type Row = Record<string, unknown>;
type Tx = Parameters<Parameters<Sql["begin"]>[1]>[0];
const uid = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;
const CHUNK = 500;

export interface ExistingPatient {
  id: string;
  fullName: string;
  inOrg: boolean;
}

/** DNI (sin puntos ni espacios) → ficha existente, y si ya está en este consultorio. */
export async function lookupPatientsByDni(
  dnis: string[],
  orgId: string,
  db: Sql | Tx = getSql(),
): Promise<Map<string, ExistingPatient>> {
  const out = new Map<string, ExistingPatient>();
  for (let i = 0; i < dnis.length; i += 2000) {
    const part = dnis.slice(i, i + 2000);
    const rows = (await db`
      SELECT p.id, p.full_name, replace(replace(p.dni, '.', ''), ' ', '') AS bare,
             EXISTS (SELECT 1 FROM patient_organizations po
                     WHERE po.patient_id = p.id AND po.organization_id = ${orgId}) AS in_org
      FROM patients p
      WHERE replace(replace(p.dni, '.', ''), ' ', '') = ANY(${part})`) as unknown as Row[];
    for (const r of rows) {
      out.set(r.bare as string, { id: r.id as string, fullName: r.full_name as string, inOrg: Boolean(r.in_org) });
    }
  }
  return out;
}

export interface NewImportedPatient {
  fullName: string;
  dni: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  coverage: string;
}

export interface ApplyArgs {
  orgId: string;
  userId: string;
  userName: string;
  filename: string;
  /** Fichas que no existen todavía. */
  create: NewImportedPatient[];
  /** Fichas existentes (ya validadas por el dominio) que hay que sumar al consultorio. */
  link: string[];
  summary: Record<string, number>;
  note: string;
}

/** Otra importación del mismo consultorio está corriendo ahora mismo. */
export class ImportBusyError extends Error {}

/** Una importación se puede deshacer durante estos días. */
export const IMPORT_UNDO_DAYS = 7;
const undoDeadline = (createdAt: string) => new Date(new Date(createdAt).getTime() + IMPORT_UNDO_DAYS * 86_400_000).toISOString();

export interface ApplyResult {
  batchId: string;
  created: number;
  linked: number;
}

/**
 * Una sola transacción: el lote entero se aplica o no se aplica nada. Se vuelve a
 * consultar por DNI adentro de la transacción para no duplicar fichas si alguien
 * importó lo mismo en paralelo.
 */
export async function applyPatientImport(a: ApplyArgs): Promise<ApplyResult> {
  const now = realNowIso();
  const batchId = uid("imp");
  return getSql().begin(async (tx) => {
    // Una importación a la vez por consultorio (el candado se suelta solo al terminar la transacción).
    const [lock] = (await tx`SELECT pg_try_advisory_xact_lock(hashtext(${"import:" + a.orgId})) AS ok`) as unknown as Row[];
    if (!lock?.ok) throw new ImportBusyError();
    await tx`
      INSERT INTO import_batches (id, organization_id, source, filename, created_by, created_by_name, created_at, summary)
      VALUES (${batchId}, ${a.orgId}, 'csv-pacientes', ${a.filename.slice(0, 200)}, ${a.userId}, ${a.userName}, ${now}, ${JSON.stringify(a.summary)})`;

    const dnis = a.create.map((p) => p.dni);
    const already = await lookupPatientsByDni(dnis, a.orgId, tx);
    const notes = encryptField(a.note);
    const empty = encryptField("[]");

    const fresh = a.create.filter((p) => !already.has(p.dni));
    const members: { patient_id: string; organization_id: string; joined_at: string }[] = [];
    const batchRows: { batch_id: string; patient_id: string; created: boolean; joined: boolean }[] = [];

    for (let i = 0; i < fresh.length; i += CHUNK) {
      const part = fresh.slice(i, i + CHUNK).map((p) => ({
        id: uid("pat"),
        full_name: p.fullName,
        dni: p.dni,
        date_of_birth: p.dateOfBirth,
        phone: p.phone,
        email: p.email,
        coverage: p.coverage,
        allergies: empty,
        active_conditions: empty,
        notes,
      }));
      await tx`INSERT INTO patients ${tx(part)}`;
      for (const r of part) {
        members.push({ patient_id: r.id, organization_id: a.orgId, joined_at: now });
        batchRows.push({ batch_id: batchId, patient_id: r.id, created: true, joined: true });
      }
    }

    // Existentes: se suman solo si todavía no están en este consultorio.
    const toLink = [...new Set([...a.link, ...[...already.values()].filter((e) => !e.inOrg).map((e) => e.id)])];
    const alreadyIn = new Set<string>();
    for (let i = 0; i < toLink.length; i += 2000) {
      const rows = (await tx`
        SELECT patient_id FROM patient_organizations
        WHERE organization_id = ${a.orgId} AND patient_id = ANY(${toLink.slice(i, i + 2000)})`) as unknown as Row[];
      for (const r of rows) alreadyIn.add(r.patient_id as string);
    }
    for (const id of toLink) {
      if (alreadyIn.has(id)) continue;
      members.push({ patient_id: id, organization_id: a.orgId, joined_at: now });
      batchRows.push({ batch_id: batchId, patient_id: id, created: false, joined: true });
    }

    for (let i = 0; i < members.length; i += CHUNK) {
      await tx`INSERT INTO patient_organizations ${tx(members.slice(i, i + CHUNK))} ON CONFLICT DO NOTHING`;
    }
    for (let i = 0; i < batchRows.length; i += CHUNK) {
      await tx`INSERT INTO import_batch_patients ${tx(batchRows.slice(i, i + CHUNK))}`;
    }
    return {
      batchId,
      created: batchRows.filter((r) => r.created).length,
      linked: batchRows.filter((r) => !r.created).length,
    };
  });
}

export interface ImportBatch {
  id: string;
  filename: string;
  createdAt: string;
  createdByName: string;
  summary: Record<string, number>;
  undoneAt: string | null;
  /** ¿Todavía se puede deshacer? (no está deshecha y no pasaron 7 días) */
  canUndo: boolean;
}

export async function listImportBatches(orgId: string): Promise<ImportBatch[]> {
  const rows = (await getSql()`
    SELECT * FROM import_batches WHERE organization_id = ${orgId} ORDER BY created_at DESC LIMIT 20`) as unknown as Row[];
  return rows.map((r) => ({
    id: r.id as string,
    filename: r.filename as string,
    createdAt: r.created_at as string,
    createdByName: r.created_by_name as string,
    summary: JSON.parse((r.summary as string) || "{}"),
    undoneAt: (r.undone_at as string) ?? null,
    canUndo: !r.undone_at && undoDeadline(r.created_at as string) > realNowIso(),
  }));
}

export interface UndoResult {
  removed: number;
  /** Fichas que ya tienen actividad (turnos, consultas, cobros…) y por eso se dejan. */
  kept: number;
  /** Fichas sin vínculo con el consultorio pero que no se pudieron borrar (tienen un login u otros datos). */
  dependent: number;
}

/**
 * Deshace un lote del consultorio. Solo saca lo que el lote puso y que todavía no tiene
 * actividad: una ficha con turnos o consultas se conserva (borrarla rompería historia clínica).
 * Las fichas que ya existían antes del lote solo se desvinculan; nunca se borran.
 */
export async function undoPatientImport(orgId: string, batchId: string): Promise<UndoResult | "expired" | null> {
  return getSql().begin(async (tx) => {
    const [batch] = (await tx`
      SELECT id, undone_at, created_at FROM import_batches WHERE id = ${batchId} AND organization_id = ${orgId} FOR UPDATE`) as unknown as Row[];
    if (!batch || batch.undone_at) return null;
    if (undoDeadline(batch.created_at as string) < realNowIso()) return "expired" as const;
    const items = (await tx`
      SELECT patient_id, created FROM import_batch_patients WHERE batch_id = ${batchId}`) as unknown as Row[];

    // Con actividad en este consultorio (turnos o consultas): no se toca.
    const ids = items.map((i) => i.patient_id as string);
    const active = new Set<string>();
    for (let i = 0; i < ids.length; i += 2000) {
      const rows = (await tx`
        SELECT DISTINCT patient_id FROM (
          SELECT patient_id FROM appointments WHERE organization_id = ${orgId} AND patient_id = ANY(${ids.slice(i, i + 2000)})
          UNION ALL
          SELECT patient_id FROM consultations WHERE organization_id = ${orgId} AND patient_id = ANY(${ids.slice(i, i + 2000)})
        ) a`) as unknown as Row[];
      for (const r of rows) active.add(r.patient_id as string);
    }
    const free = items.filter((i) => !active.has(i.patient_id as string));
    const freeIds = free.map((i) => i.patient_id as string);

    for (let i = 0; i < freeIds.length; i += 2000) {
      await tx`DELETE FROM patient_organizations WHERE organization_id = ${orgId} AND patient_id = ANY(${freeIds.slice(i, i + 2000)})`;
    }

    // Fichas nacidas en este lote: se borran solo si nadie más las usa (otro consultorio, un login, fotos…).
    const born = free.filter((i) => i.created).map((i) => i.patient_id as string);
    let deleted = 0;
    const bulk = async (ids: string[]) =>
      tx.savepoint(async (sp) => {
        await sp`DELETE FROM import_batch_patients WHERE patient_id = ANY(${ids})`;
        await sp`DELETE FROM patients p WHERE p.id = ANY(${ids})
                 AND NOT EXISTS (SELECT 1 FROM patient_organizations po WHERE po.patient_id = p.id)`;
      });
    try {
      // Camino rápido: un solo borrado. Si alguna ficha tiene dependencias (login, fotos…) falla entero y se
      // cae al camino lento, ficha por ficha.
      for (let i = 0; i < born.length; i += 2000) await bulk(born.slice(i, i + 2000));
      deleted = born.length;
    } catch {
      for (const pid of born) {
        try {
          await bulk([pid]);
          deleted++;
        } catch {
          // Tiene un login, fotos u otra dependencia: la ficha queda, ya sin vínculo con este consultorio.
        }
      }
    }
    await tx`UPDATE import_batches SET undone_at = ${realNowIso()} WHERE id = ${batchId}`;
    return { removed: free.length, kept: active.size, dependent: born.length - deleted };
  });
}
