/**
 * Presentation helpers shared by the read endpoints (`/api/system`,
 * `/api/calendar-grid`): "what can this actor do to this appointment by hand"
 * and a flattened view of a pending change request.
 */
import {
  getAppointment,
  getPatient,
  getProvider,
  getProviderSettings,
} from "@/lib/db/repo";
import { minutesUntil } from "@/lib/domain/clock";
import type { Actor, Appointment, AppointmentChangeRequest, ProviderSettings } from "@/lib/domain/types";

export interface ManageFlags {
  canCancel: boolean;
  canReschedule: boolean;
  needsApproval: boolean;
  blockedReason: string | null;
}

/** What the caller may do to `appt` from the manual UI. */
export async function manageFlags(
  actor: Actor,
  appt: Appointment,
  /** Ajustes ya cargados (listados largos los traen en bloque para no consultar por turno). */
  preloaded?: ProviderSettings,
): Promise<ManageFlags> {
  const off: ManageFlags = { canCancel: false, canReschedule: false, needsApproval: false, blockedReason: null };
  if (appt.status !== "scheduled") return off;
  const minsUntil = minutesUntil(appt.start);
  if (minsUntil <= 0) return off;

  const settings = preloaded ?? (await getProviderSettings(appt.providerId));

  if (actor.role === "paciente") {
    if (settings.whoCanChange === "staff_only") {
      return { ...off, blockedReason: "El profesional gestiona estos cambios desde recepción." };
    }
    const hoursUntil = minsUntil / 60;
    const needsApproval = hoursUntil < 24 && settings.lateChangePolicy === "needs_approval";
    return { canCancel: true, canReschedule: true, needsApproval, blockedReason: null };
  }

  if (actor.role === "medico") {
    const mine = appt.providerId === actor.activeOrg?.providerId;
    return { canCancel: mine, canReschedule: mine, needsApproval: false, blockedReason: null };
  }

  // recepción
  return { canCancel: true, canReschedule: true, needsApproval: false, blockedReason: null };
}

export async function changeRequestView(r: AppointmentChangeRequest) {
  const [appt, patient, provider] = await Promise.all([
    getAppointment(r.appointmentId),
    getPatient(r.patientId),
    getProvider(r.providerId),
  ]);
  return {
    id: r.id,
    kind: r.kind,
    patientName: patient?.fullName ?? r.patientId,
    providerName: provider?.name ?? r.providerId,
    reason: r.reason,
    requestedBy: r.requestedBy,
    createdAt: r.createdAt,
    currentStart: appt?.start ?? null,
    appointmentStatus: appt?.status ?? null,
  };
}
