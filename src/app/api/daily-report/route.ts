import { actorFromRequest } from "@/lib/auth/actor";
import { todayIso } from "@/lib/domain/clock";
import { closeDay } from "@/lib/domain/close-day";
import { buildDayReport, getSavedDailyReport } from "@/lib/db/repo";

/** Caja del día (solo lectura). Médico: lo suyo; recepción: todo el consultorio. */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const org = actor.activeOrg;
  if (actor.role === "paciente" || !org) return Response.json({ error: "Solo para el equipo." }, { status: 403 });
  const url = new URL(req.url);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("date") ?? "") ? url.searchParams.get("date")! : todayIso();
  const providerId = actor.role === "medico" ? org.providerId : undefined;
  const report = await buildDayReport(org.id, date, providerId);
  const closed = actor.role === "recepcion" ? Boolean(await getSavedDailyReport(org.id, date, "")) : false;
  return Response.json({ report, closed, today: todayIso() });
}

/** Cierra la caja de hoy (solo recepción): guarda el resumen del consultorio y de cada profesional. */
export async function POST(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const r = await closeDay(actor);
  return r.ok ? Response.json({ ok: true }) : Response.json({ ok: false, error: r.error }, { status: 403 });
}
