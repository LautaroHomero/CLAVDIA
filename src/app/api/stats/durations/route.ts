import { actorFromRequest } from "@/lib/auth/actor";
import { attentionStats } from "@/lib/db/repo";
import { suggestedMinutes } from "@/lib/domain/agenda-insights";

/** Cuánto tarda realmente cada médico en atender (médico: el suyo; recepción: todo el consultorio). */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor || actor.role === "paciente" || !actor.activeOrg) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  const days = Number(new URL(req.url).searchParams.get("days")) || 90;
  const stats = await attentionStats(actor.activeOrg.id, {
    providerId: actor.role === "medico" ? actor.activeOrg.providerId : undefined,
    days,
  });
  // Sugerencia de duración de turno cuando lo medido se aleja de lo agendado.
  return Response.json({ days, stats: stats.map((s) => ({ ...s, suggestedMinutes: suggestedMinutes(s) })) });
}
