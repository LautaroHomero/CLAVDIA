import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { getAppointment, getProviderNames, listSignedConsultationsForPatient, patientInOrg } from "@/lib/db/repo";

/**
 * Historia clínica de un paciente: las consultas FIRMADAS por el/la profesional que consulta.
 * Es dato clínico: solo médicos, solo de su propio consultorio y solo lo que firmaron ellos.
 * No incluye la transcripción (se pide aparte, por visita).
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const org = actor.activeOrg;
  if (actor.role !== "medico" || !org?.providerId) {
    return Response.json({ error: "La historia clínica es solo para el/la profesional." }, { status: 403 });
  }
  const { id } = await ctx.params;
  if (!(await patientInOrg(id, org.id))) {
    return Response.json({ error: "Ese paciente no está en este consultorio." }, { status: 403 });
  }

  const list = await listSignedConsultationsForPatient(id, org.id, org.providerId);
  const names = await getProviderNames([org.providerId]);
  const visits = await Promise.all(
    list.map(async (c) => {
      const appt = c.appointmentId ? await getAppointment(c.appointmentId) : undefined;
      const when = c.signedAt ?? c.createdAt;
      return {
        id: c.id,
        signedAt: when,
        providerName: names.get(c.providerId) ?? "",
        reason: appt?.reason ?? c.note?.motivo ?? "Consulta",
        note: c.note,
        executed: c.executed,
        durationSeconds: c.durationSeconds,
      };
    }),
  );
  await audit({ action: "consultation.read", actor, resourceType: "patient", resourceId: id, patientId: id, detail: `historia: ${visits.length}`, req });
  return Response.json({ ok: true, visits });
}
