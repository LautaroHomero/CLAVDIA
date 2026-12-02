import { authorizedCronRequest } from "@/lib/auth/cron";
import { listAllActiveProviders, regenerateProviderSlots } from "@/lib/db/repo";
import { realNowIso } from "@/lib/domain/clock";

// Always recompute at request time — never cache/prerender this.
export const dynamic = "force-dynamic";

/**
 * Rueda hacia adelante la ventana de `slots` reservables de cada profesional
 * activo, a partir de su horario configurado (patrón semanal + overrides).
 * Meant to be hit once a día por un cron externo (ver README §8 y
 * `cron/reminders/route.ts`, del mismo estilo). Usa la fecha real del
 * sistema — no `todayIso()` (`src/lib/domain/clock.ts`), que queda fijo desde
 * que arrancó el proceso y no "rueda" por sí sola día a día.
 */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) {
    console.warn("[cron/regenerate-schedules] CRON_SECRET no configurado: el endpoint queda sin protección por secreto.");
  }
  if (!authorizedCronRequest(req)) {
    return Response.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }

  const time = realNowIso();
  const date = time.slice(0, 10);
  const providers = await listAllActiveProviders();

  let created = 0;
  let removed = 0;
  let conflicts = 0;
  for (const p of providers) {
    const r = await regenerateProviderSlots(p.id, p.organizationId, { fromDate: date, nowIso: time });
    created += r.created;
    removed += r.removed;
    conflicts += r.conflicts;
  }

  return Response.json({ ok: true, providers: providers.length, created, removed, conflicts });
}
