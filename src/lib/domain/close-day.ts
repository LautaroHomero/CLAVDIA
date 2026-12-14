// Cierre del día: una sola implementación para la tool del agente y el botón de Caja.

import { buildDayReport, saveDailyReport, type DayReport } from "@/lib/db/repo";
import { todayIso } from "./clock";
import type { Actor } from "./types";

/** Calcula y guarda el resumen del consultorio y el de cada profesional. Solo recepción. */
export async function closeDay(
  actor: Actor | undefined,
  date?: string,
): Promise<{ ok: true; report: DayReport } | { ok: false; error: string }> {
  if (actor?.role !== "recepcion") return { ok: false, error: "El cierre del día lo hace recepción." };
  const orgId = actor.activeOrg?.id;
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  const day = date?.trim() || todayIso();
  const report = await buildDayReport(orgId, day);
  await saveDailyReport(orgId, day, "", actor.name, report);
  for (const p of report.providers) {
    await saveDailyReport(orgId, day, p.providerId, actor.name, await buildDayReport(orgId, day, p.providerId));
  }
  return { ok: true, report };
}
