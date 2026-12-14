import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { listStudyOrders } from "@/lib/db/records-repo";
import { patientInOrg } from "@/lib/db/repo";

/**
 * Estudios pedidos a un paciente. Es dato clínico, con la misma regla que la historia clínica:
 * solo médicos, solo de su consultorio y solo lo que pidieron ellos.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const org = actor.activeOrg;
  if (actor.role !== "medico" || !org?.providerId) {
    return Response.json({ error: "Los estudios son solo para el/la profesional." }, { status: 403 });
  }
  const { id } = await ctx.params;
  if (!(await patientInOrg(id, org.id))) {
    return Response.json({ error: "Ese paciente no está en este consultorio." }, { status: 403 });
  }
  const studies = await listStudyOrders(id, org.id, org.providerId);
  await audit({ action: "patient.read", actor, resourceType: "studies", resourceId: id, patientId: id, req });
  return Response.json({ ok: true, studies });
}
