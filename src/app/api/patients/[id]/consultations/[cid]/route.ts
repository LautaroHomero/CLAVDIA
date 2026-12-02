import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { ownConsultation } from "@/lib/domain/consultation";
import { getAppointment, getProviderNames } from "@/lib/db/repo";

/** Ficha de una visita firmada, con transcripción. Solo el/la profesional que la firmó. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; cid: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "No autenticado." }, { status: 401 });
  const { id, cid } = await ctx.params;
  const r = await ownConsultation(actor, cid);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  const c = r.c;
  if (c.patientId !== id || c.status !== "signed") {
    return Response.json({ error: "Consulta no encontrada." }, { status: 404 });
  }
  const [names, appt] = await Promise.all([getProviderNames([c.providerId]), c.appointmentId ? getAppointment(c.appointmentId) : undefined]);
  await audit({ action: "consultation.read", actor, resourceType: "consultation", resourceId: c.id, patientId: c.patientId, req });
  return Response.json({
    ok: true,
    visit: {
      id: c.id,
      signedAt: c.signedAt ?? c.createdAt,
      providerName: names.get(c.providerId) ?? "",
      reason: appt?.reason ?? c.note?.motivo ?? "Consulta",
      note: c.note,
      executed: c.executed,
      transcript: c.transcript,
      durationSeconds: c.durationSeconds,
    },
  });
}
