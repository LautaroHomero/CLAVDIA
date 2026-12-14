/**
 * Shared appointment mutations — booking, cancelling and rescheduling — used by
 * BOTH the agent tools (`src/workflows/secretary/tools.ts`) and the manual REST
 * endpoints (`src/app/api/appointments/**`). Callers are responsible for
 * authorization (role / org / ownership); this module only touches the data and
 * keeps the live-agenda notices in sync.
 */
import { todayIso, isStaleStart } from "@/lib/domain/clock";
import { sendPushToPatient } from "@/lib/notify/push";
import {
  notifyAppointmentBooked,
  notifyAppointmentCancelled,
  notifyAppointmentRescheduled,
} from "@/lib/domain/appointment-notifications";
import {
  bookSlot,
  cancelAppointmentById,
  clearNoticesForAppointment,
  setAppointmentStatus,
  markArrived,
  reopenAppointment,
  startAttention,
  finishAttention,
  earlierOpeningToday,
  getAppointment,
  getSlot,
  listPatientNotices,
  priceForReason,
  providerAgenda,
  restoreCancelledAppointment,
  replacePatientNotice,
  setAppointmentPrice,
} from "@/lib/db/repo";
import { getCatalogItem } from "@/lib/db/billing-repo";
import { carryConsultationLink } from "@/lib/db/records-repo";
import { offerFreedSlot } from "@/lib/domain/waitlist";
import type { Appointment } from "@/lib/domain/types";

export type SchedulingResult<T> = ({ ok: true } & T) | { ok: false; error: string };

export interface WaitingNotice {
  patient: string;
  message: string;
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Recompute the "your turn may run late / a slot opened earlier" notices for
 * everyone still waiting on a provider today. Moved here from tools.ts so the
 * manual flow refreshes them exactly like the agent flow does.
 */
export async function refreshWaitingNotices(
  orgId: string,
  providerId: string,
): Promise<WaitingNotice[]> {
  const agenda = await providerAgenda(providerId, todayIso());
  const out: WaitingNotice[] = [];
  for (const e of [...(agenda.next ? [agenda.next] : []), ...agenda.upcoming]) {
    // Turno cuyo horario ya pasó (nadie lo cerró): no se avisa ni se deja un aviso vigente.
    if (isStaleStart(`${todayIso()}T${e.scheduled}:00`)) {
      await clearNoticesForAppointment(e.appointmentId);
      continue;
    }
    const earlier = await earlierOpeningToday(providerId, todayIso(), e.estimated);
    let msg: string | null = null;
    if (e.delayMinutes >= 10) {
      msg =
        `Se demoró un turno anterior. Tu cita de las ${e.scheduled} se estima ahora ~${e.estimated} ` +
        `(la agenda va +${e.delayMinutes} min). Si te queda mejor, podés venir más tarde` +
        (earlier ? `, o adelantarte: hay lugar ${earlier.time}.` : ".");
    } else if (earlier && toMin(e.scheduled) - toMin(earlier.time) >= 15) {
      msg =
        `Se liberó un turno más temprano con ${agenda.providerName}: hay lugar ${earlier.time} ` +
        `(el tuyo es ${e.scheduled}). Si te sirve, podés adelantarte.`;
    }
    if (msg) {
      // Solo se notifica si el aviso es nuevo o cambió (esta función corre seguido).
      const already = (await listPatientNotices(e.patientId, todayIso())).some((n) => n.message === msg);
      await replacePatientNotice(orgId, e.appointmentId, e.patientId, todayIso(), msg);
      if (!already) {
        await sendPushToPatient(e.patientId, {
          title: e.delayMinutes >= 10 ? `Demora de ${e.delayMinutes} min` : "Se liberó un horario antes",
          body: msg,
          url: "/",
          tag: `aviso-${e.appointmentId}`,
        });
      }
      out.push({ patient: e.patientName, message: msg });
    } else {
      await clearNoticesForAppointment(e.appointmentId);
    }
  }
  return out;
}

export async function bookAppointment(args: {
  organizationId: string;
  patientId: string;
  slotId: string;
  reason: string;
  createdVia?: Appointment["createdVia"];
  /** Práctica del catálogo: fija precio y duración (puede ocupar varios slots seguidos). */
  itemId?: string;
  /** false = no avisar todavía (turno retenido esperando la seña; se avisa al pagar). */
  notify?: boolean;
}): Promise<SchedulingResult<{ appointment: Appointment; price: number }>> {
  const slot = await getSlot(args.slotId);
  if (!slot) return { ok: false, error: `El horario ${args.slotId} no existe.` };
  if (slot.taken) return { ok: false, error: `El horario ${args.slotId} ya fue tomado.` };
  const item = args.itemId ? await getCatalogItem(args.organizationId, args.itemId) : undefined;
  if (args.itemId && (!item || !item.active || (item.providerId && item.providerId !== slot.providerId))) {
    return { ok: false, error: "Esa práctica no está disponible con este profesional." };
  }
  try {
    const appointment = await bookSlot({
      ...args,
      reason: args.reason || item?.name || "Consulta",
      durationMinutes: item?.durationMinutes,
    });
    const price = item ? item.amount : await priceForReason(appointment.providerId, args.reason);
    await setAppointmentPrice(appointment.id, price);
    if (args.notify !== false) await notifyAppointmentBooked(appointment);
    return { ok: true, appointment, price };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function cancelAppointment(
  appointmentId: string,
): Promise<SchedulingResult<{ appointment: Appointment; notices: WaitingNotice[] }>> {
  const existing = await getAppointment(appointmentId);
  if (!existing) return { ok: false, error: `El turno ${appointmentId} no existe.` };
  if (existing.status !== "scheduled") {
    return { ok: false, error: `El turno ${appointmentId} está ${existing.status}.` };
  }
  const appointment = await cancelAppointmentById(appointmentId);
  await clearNoticesForAppointment(appointmentId);
  await notifyAppointmentCancelled(appointment);
  // El horario liberado se le ofrece a quienes lo esperan.
  await offerFreedSlot(existing);
  const notices = existing.start.startsWith(todayIso())
    ? await refreshWaitingNotices(existing.organizationId, existing.providerId)
    : [];
  return { ok: true, appointment, notices };
}

export async function rescheduleAppointment(
  appointmentId: string,
  newSlotId: string,
): Promise<
  SchedulingResult<{ appointment: Appointment; previousAppointmentId: string; notices: WaitingNotice[] }>
> {
  const existing = await getAppointment(appointmentId);
  if (!existing) return { ok: false, error: `El turno ${appointmentId} no existe.` };
  if (existing.status !== "scheduled") {
    return { ok: false, error: `El turno ${appointmentId} está ${existing.status}.` };
  }
  const slot = await getSlot(newSlotId);
  if (!slot || slot.taken) {
    return { ok: false, error: `El nuevo horario ${newSlotId} no está disponible.` };
  }
  await cancelAppointmentById(appointmentId);
  await clearNoticesForAppointment(appointmentId);
  let appointment: Appointment;
  try {
    appointment = await bookSlot({
      organizationId: existing.organizationId,
      patientId: existing.patientId,
      slotId: newSlotId,
      reason: existing.reason,
      createdVia: existing.createdVia,
      itemId: existing.itemId,
      // Una práctica larga necesita slots seguidos; una consulta común ocupa el turno que
      // tenga hoy el profesional, aunque la original se haya dado con otra duración.
      durationMinutes: existing.itemId ? existing.durationMinutes : undefined,
    });
  } catch (err) {
    // No se pudo tomar el nuevo horario: el turno original sigue en pie.
    await restoreCancelledAppointment(existing);
    return { ok: false, error: (err as Error).message };
  }
  await setAppointmentPrice(
    appointment.id,
    existing.price || (await priceForReason(appointment.providerId, existing.reason)),
  );
  await carryConsultationLink(appointmentId, appointment.id);
  await notifyAppointmentRescheduled(existing, appointment);
  await offerFreedSlot(existing); // el horario que dejó libre
  const notices =
    existing.start.startsWith(todayIso()) || appointment.start.startsWith(todayIso())
      ? await refreshWaitingNotices(existing.organizationId, existing.providerId)
      : [];
  return { ok: true, appointment, previousAppointmentId: appointmentId, notices };
}

/**
 * Da por terminado un turno que ya empezó: "atendido" (suma a la recaudación) o
 * "ausente". Lo pueden hacer el médico, recepción o el propio paciente — la
 * autorización se chequea en cada caller. Libera los avisos de espera que dependían de él.
 */
export async function closeAppointment(
  appointmentId: string,
  outcome: "completed" | "no-show",
): Promise<SchedulingResult<{ appointment: Appointment }>> {
  const appt = await getAppointment(appointmentId);
  if (!appt) return { ok: false, error: `El turno ${appointmentId} no existe.` };
  if (appt.status !== "scheduled" && appt.status !== "in-progress") {
    return { ok: false, error: `El turno ya está ${appt.status}.` };
  }
  await setAppointmentStatus(appointmentId, outcome);
  await clearNoticesForAppointment(appointmentId);
  if (outcome === "completed" && !appt.price) {
    await setAppointmentPrice(appointmentId, await priceForReason(appt.providerId, appt.reason));
  }
  const closed = (await getAppointment(appointmentId)) ?? appt;
  // Quienes siguen esperando ven la agenda corrida y sin el turno cerrado.
  if (appt.start.startsWith(todayIso())) await refreshWaitingNotices(appt.organizationId, appt.providerId);
  return { ok: true, appointment: closed };
}


// ---------------------------------------------------------------------------
// Flujo del día: sala de espera → consulta → atendido / se fue / ausente / canceló
// ---------------------------------------------------------------------------

/** Estado "de recepción" de un turno: "waiting" = programado y ya llegó (sala de espera). */
export type FlowState = "scheduled" | "waiting" | "in-progress" | "completed" | "left" | "no-show" | "cancelled";
export type FlowTarget = FlowState;

export const flowState = (a: Pick<Appointment, "status" | "arrivedAt">): FlowState =>
  a.status === "scheduled" && a.arrivedAt ? "waiting" : (a.status as FlowState);

/**
 * A qué estados se puede pasar desde el actual. Es la única tabla de transiciones:
 * el endpoint la valida y /api/today se la manda a la pantalla (que no repite reglas).
 * Los pasos de "hoy" (llegó, en consulta, se fue, ausente) solo valen el día del turno;
 * cancelar sirve cualquier día. Un turno cancelado no se reabre: se agenda de nuevo.
 */
export function allowedFlow(a: Pick<Appointment, "status" | "arrivedAt" | "start">, today: string = todayIso()): FlowTarget[] {
  const isToday = a.start.startsWith(today);
  switch (flowState(a)) {
    case "scheduled":
      return isToday ? ["waiting", "in-progress", "no-show", "cancelled"] : ["cancelled"];
    case "waiting":
      return ["in-progress", "left", "cancelled", "scheduled"];
    case "in-progress":
      return ["completed", "left", "scheduled"];
    case "completed":
    case "left":
    case "no-show":
      return ["scheduled"];
    default:
      return [];
  }
}

/** Mueve un turno a otro estado del flujo (autorización: la verifica quien llama). */
export async function moveAppointmentFlow(
  appointmentId: string,
  to: FlowTarget,
): Promise<SchedulingResult<{ appointment: Appointment; from: FlowState }>> {
  const appt = await getAppointment(appointmentId);
  if (!appt) return { ok: false, error: `El turno ${appointmentId} no existe.` };
  const from = flowState(appt);
  if (!allowedFlow(appt).includes(to)) {
    return { ok: false, error: `No se puede pasar de «${from}» a «${to}».` };
  }

  switch (to) {
    case "waiting":
      await markArrived(appointmentId);
      break;
    case "in-progress":
      await startAttention(appointmentId);
      break;
    case "completed":
      if (appt.status === "in-progress") await finishAttention(appointmentId);
      else {
        const r = await closeAppointment(appointmentId, "completed");
        if (!r.ok) return r;
      }
      break;
    case "no-show": {
      const r = await closeAppointment(appointmentId, "no-show");
      if (!r.ok) return r;
      break;
    }
    case "left":
      await setAppointmentStatus(appointmentId, "left");
      await clearNoticesForAppointment(appointmentId);
      break;
    case "cancelled": {
      const r = await cancelAppointment(appointmentId);
      if (!r.ok) return r;
      break;
    }
    case "scheduled":
      await reopenAppointment(appointmentId, from === "waiting");
      break;
  }

  // Quien sigue esperando ve la agenda corrida con el cambio.
  if (appt.start.startsWith(todayIso()) && to !== "cancelled") {
    await refreshWaitingNotices(appt.organizationId, appt.providerId);
  }
  return { ok: true, appointment: (await getAppointment(appointmentId)) ?? appt, from };
}
