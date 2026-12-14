import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { consultationView, ownConsultation } from "@/lib/domain/consultation";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const r = await ownConsultation(actor, (await ctx.params).id);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  await audit({ action: "consultation.read", actor, resourceType: "consultation", resourceId: r.c.id, patientId: r.c.patientId, req });
  return Response.json(await consultationView(r.c));
}
