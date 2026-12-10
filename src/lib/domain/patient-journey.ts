/*
 * Lo que el paciente hace desde un link (recordatorio, oferta de la lista de espera) o desde la app:
 * confirmar, avisar que no va, contarle al profesional antes de ir y tomar un horario liberado.
 *
 * Autorización: el link firmado (action-link.ts) identifica el turno o la oferta; las reglas del
 * consultorio (quién puede cancelar, cambios con menos de 24 h) son las MISMAS que en la app,
 * porque se pasa por `appointment-access.ts` con el paciente dueño del turno.
 */
import { linkUrl, signLink, type LinkPayload } from "@/lib/auth/action-link";
import {
  confirmAppointment,
  getJourney,
  getWaitlistEntry,
  INTAKE_FIELDS,
  markOnTheWay,
  saveIntake,
  setWaitlistStatus,
  upsertWaitlist,
  type Intake,
} from "@/lib/db/journey-repo";
import { getAppointment, getOrganization, getPatient, getProvider, getSlot } from "@/lib/db/repo";
import { changeRequestMessage, checkAppointmentAccess, needsSignOff, requestChange } from "./appointment-access";
import { fmtWhen } from "./appointment-notifications";
import { minutesUntil, todayIso } from "./clock";
import { bookAppointment, cancelAppointment, rescheduleAppointment } from "./scheduling";
import type { Actor, Appointment } from "./types";

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

export type JourneyResult = { ok: true; message: string } | { ok: false; error: string };

/** El paciente dueño del turno, como Actor: así se aplican las mismas reglas que en la app. */
async function ownerActor(appt: Appointment): Promise<Actor> {
  const patient = await getPatient(appt.patientId);
  return { userId: `link:${appt.patientId}`, name: patient?.fullName ?? "Paciente", role: "paciente", patientId: appt.patientId, orgs: [] };
}

/** Link de un toque para un turno (vence 2 h después del horario). */
export function appointmentLink(appt: Pick<Appointment, "id" | "start">): string {
  return linkUrl(signLink({ k: "turno", a: appt.id, exp: Date.now() + Math.max(60, minutesUntil(appt.start) + 120) * 60_000 }));
}

// ---------------------------------------------------------------------------
// Vista de un link
// ---------------------------------------------------------------------------

export type LinkView =
  | {
      kind: "turno";
      when: string;
      provider: string;
      organization: string;
      reason: string;
      status: Appointment["status"];
      confirmed: boolean;
      intake?: Intake;
      canChange: boolean;
    }
  | { kind: "oferta"; when: string; provider: string; organization: string; available: boolean; replaces?: string };

export async function linkView(p: LinkPayload): Promise<LinkView | null> {
  if (p.k === "turno") {
    const a = await getAppointment(p.a);
    if (!a) return null;
    const [prov, org, journey] = await Promise.all([getProvider(a.providerId), getOrganization(a.organizationId), getJourney(a.id)]);
    const access = await checkAppointmentAccess(await ownerActor(a), a);
    return {
      kind: "turno",
      when: fmtWhen(a.start),
      provider: prov ? `${prov.name}${prov.specialty ? ` · ${prov.specialty}` : ""}` : "",
      organization: org?.name ?? "",
      reason: a.reason,
      status: a.status,
      confirmed: Boolean(journey?.confirmedAt),
      intake: journey?.intake,
      canChange: access.ok,
    };
  }
  if (p.k !== "oferta") return null;
  const [w, slot] = await Promise.all([getWaitlistEntry(p.w), getSlot(p.s)]);
  if (!w || !slot) return null;
  const [prov, org, current] = await Promise.all([
    getProvider(slot.providerId),
    getOrganization(w.organizationId),
    w.appointmentId ? getAppointment(w.appointmentId) : Promise.resolve(undefined),
  ]);
  return {
    kind: "oferta",
    when: fmtWhen(slot.start),
    provider: prov?.name ?? "",
    organization: org?.name ?? "",
    available: !slot.taken && w.status === "waiting" && minutesUntil(slot.start) > 0,
    replaces: current?.status === "scheduled" ? fmtWhen(current.start) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------

export async function confirmFromLink(appointmentId: string): Promise<JourneyResult> {
  const a = await getAppointment(appointmentId);
  if (!a || a.status !== "scheduled") return { ok: false, error: "Ese turno ya no está vigente." };
  await confirmAppointment(a.id);
  return { ok: true, message: "¡Listo! Confirmaste tu turno." };
}

export async function cancelFromLink(appointmentId: string): Promise<JourneyResult> {
  const a = await getAppointment(appointmentId);
  if (!a) return { ok: false, error: "Ese turno no existe." };
  const actor = await ownerActor(a);
  const access = await checkAppointmentAccess(actor, a);
  if (!access.ok) return { ok: false, error: access.error };
  if (await needsSignOff(actor, a)) {
    const { duplicate } = await requestChange(actor, a, "cancel");
    return { ok: true, message: changeRequestMessage("cancel", duplicate) };
  }
  const r = await cancelAppointment(a.id);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, message: "Cancelaste el turno. Gracias por avisar: el horario se le ofrece a otro paciente." };
}

/**
 * "Estoy en camino". No es un cambio del turno, así que no pasa por la política de cancelaciones:
 * solo exige que sea el propio paciente, hoy, y que el turno siga programado. De paso lo confirma.
 */
export async function announceOnTheWay(
  actor: Actor,
  appointmentId: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  if (actor.role !== "paciente" || !actor.patientId) return { ok: false, status: 403, error: "Solo para pacientes." };
  const a = await getAppointment(appointmentId);
  if (!a) return { ok: false, status: 404, error: "El turno no existe." };
  if (a.patientId !== actor.patientId) return { ok: false, status: 403, error: "Ese turno no pertenece a tu ficha." };
  if (a.status !== "scheduled") return { ok: false, status: 409, error: "Ese turno ya no está vigente." };
  if (!a.start.startsWith(todayIso())) return { ok: false, status: 409, error: "Podés avisar el día del turno." };
  await markOnTheWay(a.id);
  await confirmAppointment(a.id);
  return { ok: true };
}

const MAX_FIELD = 1500;

/** Limpia lo que llega del formulario: solo los campos conocidos, texto acotado. */
export function cleanIntake(raw: unknown): Intake | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const intake = Object.fromEntries(
    INTAKE_FIELDS.map((k) => [k, typeof o[k] === "string" ? (o[k] as string).trim().slice(0, MAX_FIELD) : ""]),
  ) as unknown as Intake;
  return INTAKE_FIELDS.some((k) => intake[k]) ? intake : null;
}

export async function intakeFromLink(appointmentId: string, raw: unknown): Promise<JourneyResult> {
  const a = await getAppointment(appointmentId);
  if (!a || a.status !== "scheduled") return { ok: false, error: "Ese turno ya no está vigente." };
  const intake = cleanIntake(raw);
  if (!intake) return { ok: false, error: "Completá al menos un campo." };
  await saveIntake(a.id, intake);
  await confirmAppointment(a.id); // si se tomó el trabajo de contarlo, va
  return { ok: true, message: "Gracias. Tu profesional lo va a leer antes de atenderte." };
}

/** Tomar un horario de la lista de espera: el primero que llega se lo queda. */
export async function claimOffer(waitlistId: string, slotId: string): Promise<JourneyResult> {
  const [w, slot] = await Promise.all([getWaitlistEntry(waitlistId), getSlot(slotId)]);
  if (!w || w.status !== "waiting" || !slot) return { ok: false, error: "Esta oferta ya no está vigente." };
  if (slot.taken || minutesUntil(slot.start) <= 0) return { ok: false, error: "Ese horario ya lo tomó otra persona." };
  const prov = await getProvider(slot.providerId);
  if (prov?.organizationId !== w.organizationId || (w.providerId && w.providerId !== slot.providerId)) {
    return { ok: false, error: "Esta oferta ya no está vigente." };
  }

  const current = w.appointmentId ? await getAppointment(w.appointmentId) : undefined;
  if (current?.status === "scheduled" && current.providerId === slot.providerId) {
    const r = await rescheduleAppointment(current.id, slot.id);
    if (!r.ok) return { ok: false, error: "Ese horario ya lo tomó otra persona." };
  } else {
    const r = await bookAppointment({
      organizationId: w.organizationId,
      patientId: w.patientId,
      slotId: slot.id,
      reason: current?.reason ?? "Consulta",
      createdVia: "agent",
    });
    if (!r.ok) return { ok: false, error: "Ese horario ya lo tomó otra persona." };
  }
  await setWaitlistStatus(w.id, "done");
  return { ok: true, message: `¡Es tuyo! Tenés turno el ${fmtWhen(slot.start)}.` };
}

/** El paciente se anota (desde la app) para que le avisen si se libera algo antes. */
export async function joinWaitlist(
  actor: Actor,
  args: { organizationId: string; providerId?: string; appointmentId?: string; beforeDate?: string },
): Promise<JourneyResult> {
  if (actor.role !== "paciente" || !actor.patientId) return { ok: false, error: "Solo para pacientes." };
  if (!actor.orgs.some((o) => o.id === args.organizationId)) return { ok: false, error: "No te atendés en ese consultorio." };
  if (args.providerId) {
    const prov = await getProvider(args.providerId);
    if (prov?.organizationId !== args.organizationId) return { ok: false, error: "Ese profesional no es de este consultorio." };
  }
  let before = args.beforeDate && /^\d{4}-\d{2}-\d{2}$/.test(args.beforeDate) ? args.beforeDate : undefined;
  let providerId = args.providerId;
  if (args.appointmentId) {
    const a = await getAppointment(args.appointmentId);
    if (!a || a.patientId !== actor.patientId || a.status !== "scheduled") return { ok: false, error: "Ese turno no es tuyo." };
    // Hasta el día del turno inclusive (un horario más tarde ese mismo día se descarta al ofrecer).
    before = addDays(a.start.slice(0, 10), 1);
    providerId = a.providerId;
  }
  before ??= addDays(todayIso(), 30);
  await upsertWaitlist({
    organizationId: args.organizationId,
    providerId,
    patientId: actor.patientId,
    appointmentId: args.appointmentId,
    beforeDate: before,
  });
  return { ok: true, message: "Listo: si se libera un horario antes, te avisamos al toque." };
}
