/**
 * Quién puede cancelar / reprogramar un turno a mano, y cuándo el cambio de un
 * paciente queda en revisión del profesional. Única implementación: la usan los
 * endpoints REST (`/api/appointments/[id]`) y las tools del agente, así el chat no
 * tiene reglas más flojas que la pantalla.
 */
import { createChangeRequest, getProvider, getProviderSettings, getSlot, listChangeRequests } from "@/lib/db/repo";
import { minutesUntil } from "@/lib/domain/clock";
import type { Actor, Appointment, AppointmentChangeRequest } from "@/lib/domain/types";
import { msg } from "@/lib/domain/messages";

export type Access = { ok: true } | { ok: false; status: number; error: string };

/** ¿Puede este actor tocar este turno? (dueño, consultorio, agenda del médico, que no haya empezado). */
export async function checkAppointmentAccess(actor: Actor, appt: Appointment): Promise<Access> {
  if (actor.role === "paciente") {
    if (appt.patientId !== actor.patientId) {
      return { ok: false, status: 403, error: "Ese turno no pertenece a tu ficha." };
    }
    const settings = await getProviderSettings(appt.providerId);
    if (settings.whoCanChange === "staff_only") {
      return {
        ok: false,
        status: 403,
        error: "Este profesional gestiona sus cambios desde recepción. Escribiles o usá el asistente.",
      };
    }
  } else {
    if (appt.organizationId !== actor.activeOrg?.id) {
      return { ok: false, status: 403, error: "Ese turno es de otro consultorio." };
    }
    if (actor.role === "medico" && actor.activeOrg?.providerId && appt.providerId !== actor.activeOrg.providerId) {
      return { ok: false, status: 403, error: "Ese turno no es de tu agenda." };
    }
  }
  if (appt.status !== "scheduled") {
    return { ok: false, status: 409, error: msg.appointmentNotPending(appt.status) };
  }
  // Un turno que ya empezó no se cancela ni se mueve: se cierra (atendido / ausente).
  if (minutesUntil(appt.start) <= 0) {
    return { ok: false, status: 409, error: "Ese turno ya empezó: se cierra como atendido o ausente, no se cambia." };
  }
  return { ok: true };
}

/** ¿El horario nuevo sirve para mover este turno? Mismo profesional (y por ende mismo consultorio), libre. */
export async function checkRescheduleTarget(appt: Appointment, newSlotId: string): Promise<Access> {
  const slot = await getSlot(newSlotId);
  if (!slot || slot.taken) return { ok: false, status: 409, error: "Ese horario no está disponible." };
  if (slot.providerId !== appt.providerId) {
    return { ok: false, status: 400, error: "El nuevo horario tiene que ser del mismo profesional." };
  }
  const provider = await getProvider(slot.providerId);
  if (provider?.organizationId !== appt.organizationId) {
    return { ok: false, status: 400, error: "Ese horario es de otro consultorio." };
  }
  return { ok: true };
}

/** True cuando el cambio de un paciente con menos de 24 h necesita el OK del profesional. */
export async function needsSignOff(actor: Actor, appt: Appointment): Promise<boolean> {
  if (actor.role !== "paciente") return false;
  const settings = await getProviderSettings(appt.providerId);
  return minutesUntil(appt.start) < 24 * 60 && settings.lateChangePolicy === "needs_approval";
}

/**
 * Deja el pedido de cambio en revisión del profesional. Si ya hay uno pendiente para
 * ese turno, no se duplica: se devuelve el existente.
 */
export async function requestChange(
  actor: Actor,
  appt: Appointment,
  kind: "cancel" | "reschedule",
  newSlotId?: string,
): Promise<{ request: AppointmentChangeRequest; duplicate: boolean }> {
  const pending = (await listChangeRequests({ patientId: appt.patientId, status: "pending" })).find(
    (r) => r.appointmentId === appt.id,
  );
  if (pending) return { request: pending, duplicate: true };
  const request = await createChangeRequest({
    organizationId: appt.organizationId,
    appointmentId: appt.id,
    providerId: appt.providerId,
    patientId: appt.patientId,
    kind,
    newSlotId,
    reason: appt.reason,
    requestedBy: actor.name,
  });
  return { request, duplicate: false };
}

export const changeRequestMessage = (kind: "cancel" | "reschedule", duplicate: boolean) =>
  duplicate
    ? "Ya hay un pedido de cambio de este turno en revisión del profesional."
    : kind === "cancel"
      ? "Tu pedido de cancelación quedó en revisión del profesional."
      : "Tu pedido de cambio quedó en revisión del profesional.";
