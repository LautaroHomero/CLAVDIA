/**
 * Política de reserva por pacientes (docs/system-design.md §12).
 * Una sola función, usada por todos los callers: endpoints REST, tools del agente y búsqueda.
 * Solo aplica al rol `paciente`: recepción y profesionales siempre pueden reservar.
 */
import { catalogItemForReason, getCatalogItem, type CatalogItem } from "@/lib/db/billing-repo";
import { getOrganization, getProviderSettings } from "@/lib/db/repo";
import type { PatientBooking } from "./types";

export const PATIENT_BOOKING_OFF_MESSAGE =
  "Este consultorio agenda los turnos por recepción. Comunicate con ellos para reservar.";

/** Pura: la clínica manda; el profesional solo puede restringir. */
export function effectivePatientBooking(
  org: PatientBooking,
  provider: PatientBooking | null,
): PatientBooking {
  return org === "open" && provider !== "off" ? "open" : "off";
}

/** ¿Un paciente puede reservar en esta clínica (opcionalmente con este profesional)? */
export async function patientCanBook(orgId: string, providerId?: string): Promise<boolean> {
  const org = await getOrganization(orgId);
  if (!org || org.patientBooking !== "open") return false;
  if (!providerId) return true;
  return effectivePatientBooking(org.patientBooking, (await getProviderSettings(providerId)).patientBooking) === "open";
}

/**
 * Qué práctica se reserva y si quien reserva puede elegirla. Con `itemId` se valida contra el
 * catálogo; sin él (motivo libre, flujos anteriores) se deduce por nombre, igual que el precio.
 * Para un paciente, una práctica marcada `patient_bookable = false` solo la agenda recepción.
 */
export async function resolveBookingItem(args: {
  orgId: string;
  providerId: string;
  itemId?: string;
  reason: string;
  forPatient: boolean;
}): Promise<{ ok: true; item: CatalogItem | null } | { ok: false; error: string }> {
  let item: CatalogItem | null = null;
  if (args.itemId) {
    const found = await getCatalogItem(args.orgId, args.itemId);
    const valid =
      found &&
      found.active &&
      (found.kind === "consulta" || found.kind === "tratamiento") &&
      (!found.providerId || found.providerId === args.providerId);
    if (!valid) return { ok: false, error: "Esa práctica no está disponible con este profesional." };
    item = found;
  } else {
    item = await catalogItemForReason(args.providerId, args.reason);
  }
  if (args.forPatient && item && !item.patientBookable) {
    return { ok: false, error: `"${item.name}" la agenda recepción. Comunicate con el consultorio para reservarla.` };
  }
  return { ok: true, item };
}
