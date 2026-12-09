import { randomUUID } from "node:crypto";
import { decryptField, encryptField } from "@/lib/crypto/field";
import { getSql } from "./connection";

/*
 * Recorrido del paciente antes del turno: confirmación, pre-consulta y lista de espera.
 * Aparte de `repo.ts` para no engordarlo; mismo estilo (postgres.js, filas mapeadas a mano).
 */

type Row = Record<string, unknown>;
const uid = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;

// ---------------------------------------------------------------------------
// Confirmación y pre-consulta
// ---------------------------------------------------------------------------

/** Lo que el paciente le cuenta al profesional antes de ir. Todo opcional, en sus palabras. */
export interface Intake {
  motivo: string;
  sintomas: string;
  desde: string;
  medicacion: string;
  estudios: string;
  preguntas: string;
}

export const INTAKE_FIELDS: (keyof Intake)[] = ["motivo", "sintomas", "desde", "medicacion", "estudios", "preguntas"];

export async function confirmAppointment(id: string): Promise<void> {
  await getSql()`
    UPDATE appointments SET confirmed_at = COALESCE(confirmed_at, ${new Date().toISOString()})
    WHERE id = ${id} AND status = 'scheduled'`;
}

export async function markOnTheWay(id: string): Promise<void> {
  await getSql()`
    UPDATE appointments SET on_the_way_at = COALESCE(on_the_way_at, ${new Date().toISOString()})
    WHERE id = ${id} AND status = 'scheduled'`;
}

export async function saveIntake(id: string, intake: Intake): Promise<void> {
  await getSql()`
    UPDATE appointments SET intake = ${encryptField(JSON.stringify(intake))}, intake_at = ${new Date().toISOString()}
    WHERE id = ${id} AND status = 'scheduled'`;
}

export async function getJourney(
  appointmentId: string,
): Promise<{ confirmedAt?: string; intake?: Intake; intakeAt?: string } | undefined> {
  const [r] = (await getSql()`
    SELECT confirmed_at, intake, intake_at FROM appointments WHERE id = ${appointmentId}`) as unknown as Row[];
  if (!r) return undefined;
  let intake: Intake | undefined;
  try {
    const raw = decryptField(r.intake as string);
    intake = raw ? (JSON.parse(raw) as Intake) : undefined;
  } catch {
    intake = undefined;
  }
  return {
    confirmedAt: (r.confirmed_at as string) ?? undefined,
    intake,
    intakeAt: (r.intake_at as string) ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Lista de espera
// ---------------------------------------------------------------------------

export interface WaitlistEntry {
  id: string;
  organizationId: string;
  providerId?: string;
  patientId: string;
  appointmentId?: string;
  beforeDate: string;
  status: "waiting" | "done" | "cancelled";
  lastOfferAt?: string;
  createdAt: string;
}

const toEntry = (r: Row): WaitlistEntry => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  providerId: (r.provider_id as string) ?? undefined,
  patientId: r.patient_id as string,
  appointmentId: (r.appointment_id as string) ?? undefined,
  beforeDate: r.before_date as string,
  status: r.status as WaitlistEntry["status"],
  lastOfferAt: (r.last_offer_at as string) ?? undefined,
  createdAt: r.created_at as string,
});

/** Anota (o actualiza, sin duplicar) al paciente en la lista de espera. */
export async function upsertWaitlist(args: {
  organizationId: string;
  providerId?: string;
  patientId: string;
  appointmentId?: string;
  beforeDate: string;
}): Promise<WaitlistEntry> {
  const sql = getSql();
  const [existing] = (await sql`
    SELECT * FROM waitlist
    WHERE patient_id = ${args.patientId} AND organization_id = ${args.organizationId} AND status = 'waiting'
      AND provider_id IS NOT DISTINCT FROM ${args.providerId ?? null}`) as unknown as Row[];
  if (existing) {
    await sql`
      UPDATE waitlist SET before_date = ${args.beforeDate}, appointment_id = ${args.appointmentId ?? null}
      WHERE id = ${existing.id as string}`;
    return { ...toEntry(existing), beforeDate: args.beforeDate, appointmentId: args.appointmentId };
  }
  const id = uid("wait");
  const createdAt = new Date().toISOString();
  await sql`
    INSERT INTO waitlist (id, organization_id, provider_id, patient_id, appointment_id, before_date, created_at)
    VALUES (${id}, ${args.organizationId}, ${args.providerId ?? null}, ${args.patientId}, ${args.appointmentId ?? null},
            ${args.beforeDate}, ${createdAt})`;
  return { ...args, id, status: "waiting", createdAt };
}

export async function getWaitlistEntry(id: string): Promise<WaitlistEntry | undefined> {
  const [r] = (await getSql()`SELECT * FROM waitlist WHERE id = ${id}`) as unknown as Row[];
  return r ? toEntry(r) : undefined;
}

export async function listWaitlistForPatient(patientId: string): Promise<WaitlistEntry[]> {
  const rows = (await getSql()`
    SELECT * FROM waitlist WHERE patient_id = ${patientId} AND status = 'waiting' ORDER BY created_at`) as unknown as Row[];
  return rows.map(toEntry);
}

export async function setWaitlistStatus(id: string, status: WaitlistEntry["status"]): Promise<void> {
  await getSql()`UPDATE waitlist SET status = ${status} WHERE id = ${id}`;
}

/**
 * Quiénes esperan un horario como este (del profesional o de "cualquiera" del consultorio), que
 * lo quieren antes de `before_date`, en orden de llegada.
 */
export async function waitingFor(orgId: string, providerId: string, date: string, limit: number): Promise<WaitlistEntry[]> {
  const rows = (await getSql()`
    SELECT * FROM waitlist
    WHERE organization_id = ${orgId} AND status = 'waiting'
      AND (provider_id IS NULL OR provider_id = ${providerId})
      AND before_date > ${date}
    ORDER BY created_at
    LIMIT ${limit}`) as unknown as Row[];
  return rows.map(toEntry);
}

export async function markOffered(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await getSql()`UPDATE waitlist SET last_offer_at = ${new Date().toISOString()} WHERE id = ANY(${ids})`;
}

/** El horario libre que empieza a esa hora con ese profesional (el que dejó un turno cancelado). */
export async function freeSlotAt(providerId: string, start: string): Promise<{ id: string; start: string } | undefined> {
  const [r] = (await getSql()`
    SELECT id, start FROM slots WHERE provider_id = ${providerId} AND start = ${start} AND taken = 0`) as unknown as Row[];
  return r ? { id: r.id as string, start: r.start as string } : undefined;
}

// ---------------------------------------------------------------------------
// Ausentismo
// ---------------------------------------------------------------------------

/** Ausencias y turnos cerrados por paciente en un consultorio desde `since` (YYYY-MM-DD). */
export async function noShowCounts(
  orgId: string,
  patientIds: string[],
  since: string,
): Promise<Map<string, { noShows: number; closed: number }>> {
  const out = new Map<string, { noShows: number; closed: number }>();
  if (!patientIds.length) return out;
  const rows = (await getSql()`
    SELECT patient_id,
           count(*) FILTER (WHERE status = 'no-show') AS no_shows,
           count(*) FILTER (WHERE status IN ('completed', 'no-show', 'left')) AS closed
    FROM appointments
    WHERE organization_id = ${orgId} AND patient_id = ANY(${[...new Set(patientIds)]}) AND start >= ${since}
    GROUP BY patient_id`) as unknown as Row[];
  for (const r of rows) out.set(r.patient_id as string, { noShows: Number(r.no_shows), closed: Number(r.closed) });
  return out;
}

/** Confirmación y pre-consulta de varios turnos a la vez (para la agenda del día). */
export async function journeyFlags(ids: string[]): Promise<Map<string, { confirmed: boolean; intake: boolean }>> {
  const out = new Map<string, { confirmed: boolean; intake: boolean }>();
  if (!ids.length) return out;
  const rows = (await getSql()`
    SELECT id, confirmed_at, intake_at FROM appointments WHERE id = ANY(${ids})`) as unknown as Row[];
  for (const r of rows) out.set(r.id as string, { confirmed: Boolean(r.confirmed_at), intake: Boolean(r.intake_at) });
  return out;
}

/** Turnos de hoy, todavía programados, sin confirmar y sin aviso extra, que empiezan después de `fromLocal`. */
export async function unconfirmedToday(
  today: string,
  fromLocal: string,
): Promise<{ id: string; organizationId: string; patientId: string; providerId: string; start: string }[]> {
  const rows = (await getSql()`
    SELECT id, organization_id, patient_id, provider_id, start FROM appointments
    WHERE substr(start, 1, 10) = ${today} AND start > ${fromLocal} AND status = 'scheduled'
      AND confirmed_at IS NULL AND nudge_sent_at IS NULL`) as unknown as Row[];
  return rows.map((r) => ({
    id: r.id as string,
    organizationId: r.organization_id as string,
    patientId: r.patient_id as string,
    providerId: r.provider_id as string,
    start: r.start as string,
  }));
}

export async function markNudgeSent(id: string): Promise<void> {
  await getSql()`UPDATE appointments SET nudge_sent_at = ${new Date().toISOString()} WHERE id = ${id}`;
}
