import { actorFromRequest } from "@/lib/auth/actor";
import {
  dayCounts,
  getPatientNames,
  getProviderNames,
  providerSettingsMap,
  listAppointments,
  closeStaleAppointments,
  listOpenSlots,
  listProviders,
  providerAgenda,
} from "@/lib/db/repo";
import { todayIso } from "@/lib/domain/clock";
import { manageFlags } from "@/lib/domain/appointment-view";
import type { Actor } from "@/lib/domain/types";

/** Which provider(s) the request is scoped to. médico is locked to their own. */
async function scopeProvider(
  actor: Actor,
  requested: string | null,
): Promise<string | undefined | { error: string }> {
  const orgId = actor.activeOrg?.id;
  if (!orgId) return { error: "Elegí un consultorio para seguir." };
  if (actor.role === "medico") return actor.activeOrg?.providerId;
  if (!requested || requested === "all") return undefined;
  const providers = await listProviders(orgId);
  return providers.some((p) => p.id === requested)
    ? requested
    : { error: "Ese profesional no es de este consultorio." };
}

function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role === "paciente") {
    return Response.json({ error: "Solo personal del consultorio." }, { status: 403 });
  }
  const orgId = actor.activeOrg?.id;
  if (!orgId) return Response.json({ error: "Elegí un consultorio para seguir." }, { status: 400 });

  await closeStaleAppointments();
  const url = new URL(req.url);
  const providerId = await scopeProvider(actor, url.searchParams.get("providerId"));
  if (providerId && typeof providerId === "object") {
    return Response.json({ error: providerId.error }, { status: 400 });
  }

  const oid: string = orgId, act: Actor = actor, pid: string | undefined = providerId;
  async function dayPayload(date: string) {
    const [apptRows, slotRows] = await Promise.all([
      listAppointments(oid, { providerId: pid, date }),
      listOpenSlots(oid, { providerId: pid, date }),
    ]);
    // Hoy: hora estimada y demora de cada turno pendiente (la agenda corrida por una demora).
    const agendas = new Map<string, Awaited<ReturnType<typeof providerAgenda>>>();
    if (date === todayIso()) {
      const list = await Promise.all(
        [...new Set(apptRows.map((a) => a.providerId))].map(async (pid) => [pid, await providerAgenda(pid, date)] as const),
      );
      for (const [pid, ag] of list) agendas.set(pid, ag);
    }
    // Nombres y ajustes en bloque (una consulta por tipo, no por turno).
    const [patients, provNames, settings] = await Promise.all([
      getPatientNames(apptRows.map((a) => a.patientId)),
      getProviderNames([...apptRows.map((a) => a.providerId), ...slotRows.map((s) => s.providerId)]),
      providerSettingsMap(apptRows.map((a) => a.providerId)),
    ]);
    const appts = await Promise.all(
      apptRows.map(async (a) => {
        const patient = patients.get(a.patientId);
        const provider = { name: provNames.get(a.providerId) };
        const ag = agendas.get(a.providerId);
        const live = ag && [ag.inAttention, ag.next, ...ag.upcoming].find((e) => e?.appointmentId === a.id);
        return {
          estimated: live && a.status === "scheduled" ? live.estimated : null,
          delayMinutes: live && a.status === "scheduled" ? live.delayMinutes : 0,
          id: a.id,
          time: a.start.slice(11, 16),
          startIso: a.start,
          startedAt: a.startedAt ?? null,
          patientName: patient?.fullName ?? a.patientId,
          reason: a.reason,
          status: a.status,
          providerId: a.providerId,
          providerName: provider?.name ?? a.providerId,
          manage: await manageFlags(act, a, settings.get(a.providerId)),
        };
      }),
    );
    const freeSlots = slotRows.map((s) => ({
      slotId: s.id,
      time: s.start.slice(11, 16),
      startIso: s.start,
      providerId: s.providerId,
      providerName: provNames.get(s.providerId) ?? s.providerId,
    }));
    return { date, appointments: appts, freeSlots };
  }

  const date = url.searchParams.get("date");
  if (date) return Response.json(await dayPayload(date));

  // Varios días en un solo pedido (la vista Semana): se arman en paralelo, sin 7 viajes al servidor.
  const dates = (url.searchParams.get("dates") ?? "").split(",").filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 7);
  if (dates.length) {
    const list = await Promise.all(dates.map(async (d) => [d, await dayPayload(d)] as const));
    return Response.json({ days: Object.fromEntries(list) });
  }

  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!from || !to) {
    return Response.json({ error: "Indicá 'date', o 'from' y 'to'." }, { status: 400 });
  }
  // Dos consultas agrupadas para todo el rango (antes: dos —más el armado de horarios— por cada día).
  const counts = await dayCounts(orgId, { providerId, from, to });
  const days = eachDay(from, to).map((d) => ({ date: d, appts: counts.get(d)?.appts ?? 0, free: counts.get(d)?.free ?? 0 }));
  const providers =
    actor.role === "recepcion"
      ? (await listProviders(orgId)).map((p) => ({ id: p.id, name: p.name, specialty: p.specialty }))
      : [];
  return Response.json({ from, to, providerId: providerId ?? null, providers, days });
}
