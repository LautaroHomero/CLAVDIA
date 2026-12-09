/*
 * Ficha de una visita firmada: la usan el endpoint de la pantalla y el del PDF, con el mismo
 * control de acceso (solo el/la profesional que la firmó, en su consultorio).
 */
import { getAppointment, getOrganization, getProvider } from "@/lib/db/repo";
import { listVisitDocuments } from "@/lib/db/records-repo";
import { ownConsultation } from "./consultation";
import type { Actor } from "./types";

export async function visitSheet(actor: Actor, patientId: string, consultationId: string) {
  const r = await ownConsultation(actor, consultationId);
  if (!r.ok) return r;
  const c = r.c;
  if (c.patientId !== patientId || c.status !== "signed") {
    return { ok: false as const, status: 404, error: "Consulta no encontrada." };
  }
  const [provider, organization, appt, documents] = await Promise.all([
    getProvider(c.providerId),
    getOrganization(c.organizationId),
    c.appointmentId ? getAppointment(c.appointmentId) : undefined,
    listVisitDocuments(c.id, c.organizationId, c.executed),
  ]);
  return {
    ok: true as const,
    visit: {
      id: c.id,
      signedAt: c.signedAt ?? c.createdAt,
      providerName: provider?.name ?? "",
      specialty: provider?.specialty ?? "",
      organization: organization?.name ?? "",
      reason: appt?.reason ?? c.note?.motivo ?? "Consulta",
      note: c.note,
      executed: c.executed,
      documents,
      transcript: c.transcript,
      durationSeconds: c.durationSeconds,
    },
  };
}
