import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { visitSheet } from "@/lib/domain/visit-sheet";

/** Ficha de una visita firmada, con transcripción y documentos. Solo el/la profesional que la firmó. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; cid: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id, cid } = await ctx.params;
  const r = await visitSheet(actor, id, cid);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  await audit({ action: "consultation.read", actor, resourceType: "consultation", resourceId: cid, patientId: id, req });
  return Response.json({ ok: true, visit: r.visit });
}
