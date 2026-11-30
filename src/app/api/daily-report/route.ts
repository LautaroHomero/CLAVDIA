import { actorFromRequest } from "@/lib/auth/actor";
import { DEMO_TODAY } from "@/lib/domain/clock";
import { buildDayReport, getSavedDailyReport } from "@/lib/db/repo";

/** Caja del día (solo lectura). Médico: lo suyo; recepción: todo el consultorio. */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "No autenticado." }, { status: 401 });
  const org = actor.activeOrg;
  if (actor.role === "paciente" || !org) return Response.json({ error: "Solo para el equipo." }, { status: 403 });
  const url = new URL(req.url);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("date") ?? "") ? url.searchParams.get("date")! : DEMO_TODAY;
  const providerId = actor.role === "medico" ? org.providerId : undefined;
  const report = await buildDayReport(org.id, date, providerId);
  const closed = actor.role === "recepcion" ? Boolean(await getSavedDailyReport(org.id, date, "")) : false;
  return Response.json({ report, closed, today: DEMO_TODAY });
}
