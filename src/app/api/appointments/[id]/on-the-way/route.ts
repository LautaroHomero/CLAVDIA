import { actorFromRequest } from "@/lib/auth/actor";
import { announceOnTheWay } from "@/lib/domain/patient-journey";

/** "Estoy en camino": solo el paciente dueño del turno, el día del turno. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id } = await ctx.params;
  const r = await announceOnTheWay(actor, id);
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: r.status });
  return Response.json({ ok: true });
}
