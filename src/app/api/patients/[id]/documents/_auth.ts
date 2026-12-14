import { actorFromRequest } from "@/lib/auth/actor";
import { patientInOrg } from "@/lib/db/repo";

/** Autoriza el acceso a las historias importadas: solo el/la profesional, en su consultorio. */
export async function authorizeDocs(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return { error: Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 }) };
  const org = actor.activeOrg;
  if (actor.role !== "medico" || !org?.providerId) {
    return {
      error: Response.json(
        { error: "Las historias clínicas las agregan los profesionales. Pedile al profesional de este paciente que lo haga.", code: "permiso" },
        { status: 403 },
      ),
    };
  }
  const { id } = await ctx.params;
  if (!(await patientInOrg(id, org.id))) {
    return { error: Response.json({ error: "Ese paciente no está en este consultorio." }, { status: 403 }) };
  }
  return { actor, who: { organizationId: org.id, providerId: org.providerId, userId: actor.userId, patientId: id } };
}
