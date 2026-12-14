import { actorFromRequest } from "@/lib/auth/actor";
import { audit } from "@/lib/audit";
import { realNowIso } from "@/lib/domain/clock";
import {
  getAppointmentsForPatient,
  getLabResultsForPatient,
  getOrganization,
  getPatient,
  getProvider,
} from "@/lib/db/repo";

/**
 * Historial del paciente en la app móvil: sus turnos ya pasados (atendidos,
 * cancelados, ausentes), estudios y medicación vigente. Solo el propio paciente.
 * No incluye la nota clínica de la consulta: eso lo revisa y entrega el profesional.
 */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role !== "paciente" || !actor.patientId) {
    return Response.json({ error: "Solo para pacientes." }, { status: 403 });
  }
  const patient = await getPatient(actor.patientId);
  if (!patient) return Response.json({ error: "Ficha no encontrada." }, { status: 404 });

  const orgIds = actor.orgs.map((o) => o.id);
  const now = realNowIso();
  const past = (await getAppointmentsForPatient(actor.patientId, orgIds))
    .filter((a) => a.start < now || a.status === "completed" || a.status === "cancelled" || a.status === "no-show")
    .filter((a) => a.status !== "scheduled" || a.start < now)
    .sort((a, b) => (a.start < b.start ? 1 : -1))
    .slice(0, 100);

  const visits = await Promise.all(
    past.map(async (a) => {
      const [prov, org] = await Promise.all([getProvider(a.providerId), getOrganization(a.organizationId)]);
      return {
        id: a.id,
        date: a.start.slice(0, 10),
        time: a.start.slice(11, 16),
        reason: a.reason,
        status: a.status,
        professional: prov ? `${prov.name} · ${prov.specialty}` : "",
        organization: org?.name ?? "",
      };
    }),
  );
  const labs = (await getLabResultsForPatient(actor.patientId))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((l) => ({ id: l.id, date: l.date, panel: l.panel, reviewed: l.status === "reviewed", summary: l.status === "reviewed" ? l.summary : "" }));

  await audit({ action: "patient.read", actor, resourceType: "history", resourceId: actor.patientId, patientId: actor.patientId, req });
  return Response.json({
    ok: true,
    visits,
    labs,
    medications: patient.medications.map((m) => ({ name: m.name, dose: m.dose, chronic: m.chronic })),
  });
}
