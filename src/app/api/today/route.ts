import { actorFromRequest } from "@/lib/auth/actor";
import { todayIso } from "@/lib/domain/clock";
import {
  closeStaleAppointments,
  getPatientNames,
  getProviderNames,
  noticedPatientsCount,
  providerAgenda,
} from "@/lib/db/repo";
import { getSql } from "@/lib/db/connection";
import { allowedFlow, flowState } from "@/lib/domain/scheduling";
import { journeyFlags, noShowCounts } from "@/lib/db/journey-repo";
import { atNoShowRisk } from "@/lib/domain/agenda-insights";
import { agentActivityLines } from "@/lib/domain/agent-activity";

type Tone = "done" | "live" | "late" | "idle" | "wait";

/** "Hoy · consultorio" del panel derecho: turnos del día (médico: los suyos). */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const org = actor.activeOrg;
  if (actor.role === "paciente" || !org) return Response.json({ error: "Solo para el equipo." }, { status: 403 });

  await closeStaleAppointments();
  const onlyProvider = actor.role === "medico" ? org.providerId ?? null : null;
  const rows = (await getSql()`
    SELECT id, patient_id, provider_id, start, status, started_at, arrived_at, on_the_way_at, reason, duration_minutes FROM appointments
    WHERE organization_id = ${org.id} AND substr(start, 1, 10) = ${todayIso()} AND status <> 'cancelled'
      AND (${onlyProvider}::text IS NULL OR provider_id = ${onlyProvider})
    ORDER BY start`) as unknown as { id: string; patient_id: string; provider_id: string; start: string; status: string; started_at: string | null; arrived_at: string | null; on_the_way_at: string | null; reason: string; duration_minutes: number }[];

  const agendas = new Map<string, Awaited<ReturnType<typeof providerAgenda>>>();
  // Agendas, pacientes y profesionales en paralelo / en bloque.
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const ids = rows.map((r) => r.id);
  const [agendaList, patients, provNames, flags, noShows, paidRows, noticed] = await Promise.all([
    Promise.all([...new Set(rows.map((r) => r.provider_id))].map(async (pid) => [pid, await providerAgenda(pid, todayIso())] as const)),
    getPatientNames(rows.map((r) => r.patient_id)),
    getProviderNames(rows.map((r) => r.provider_id)),
    journeyFlags(rows.map((r) => r.id)),
    noShowCounts(org.id, rows.map((r) => r.patient_id), yearAgo),
    // Lo cobrado de cada turno (seña y/o cobro): para "Cobrar", "Cobrar seña" y "sin cobrar".
    getSql()`
      SELECT appointment_id, sum(total) FILTER (WHERE kind = 'seña') AS deposits, bool_or(kind = 'cobro') AS settled
      FROM charges WHERE status = 'paid' AND appointment_id = ANY(${ids}) GROUP BY 1` as unknown as Promise<
      { appointment_id: string; deposits: string | null; settled: boolean }[]
    >,
    noticedPatientsCount(org.id, todayIso(), ids),
  ]);
  const paid = new Map(paidRows.map((p) => [p.appointment_id, { deposits: Number(p.deposits ?? 0), settled: Boolean(p.settled) }]));
  for (const [pid, ag] of agendaList) agendas.set(pid, ag);

  const items = await Promise.all(
    rows.map(async (r) => {
      const patient = patients.get(r.patient_id);
      const provider = { name: provNames.get(r.provider_id) ?? "" };
      const ag = agendas.get(r.provider_id);
      const entry = ag && [ag.inAttention, ag.next, ...ag.upcoming].find((e) => e?.appointmentId === r.id);
      let status = "—";
      let tone: Tone = "idle";
      const pay = paid.get(r.id) ?? { deposits: 0, settled: false };
      if (r.status === "completed") [status, tone] = [pay.settled ? "Atendido · cobrado" : "Atendido · sin cobrar", "done"];
      else if (r.status === "no-show") [status, tone] = ["Ausente", "done"];
      else if (r.status === "left") [status, tone] = ["Se fue", "done"];
      else if (r.status === "scheduled" && r.arrived_at) [status, tone] = ["En sala de espera", "wait"];
      else if (r.status === "in-progress") [status, tone] = ["En atención", "live"];
      else if (entry && entry.delayMinutes >= 5) [status, tone] = [`+${entry.delayMinutes} min`, "late"];
      const shortDoc = provider?.name.replace(/^(Dr\.?a?|Lic\.)\s+(\S+)\s+(.*)$/, "$1 $3") ?? "";
      return {
        id: r.id,
        time: r.start.slice(11, 16),
        startedAt: r.status === "in-progress" ? r.started_at : null,
        reason: r.reason,
        durationMinutes: r.duration_minutes,
        estimated: r.status === "scheduled" && entry && entry.delayMinutes >= 5 ? entry.estimated : null,
        who: onlyProvider ? patient?.fullName ?? "" : `${patient?.fullName ?? ""} · ${shortDoc}`,
        status,
        tone,
        // Estado de recepción, desde cuándo espera, y a qué estados se puede pasar (la pantalla no repite reglas).
        flow: flowState({ status: r.status as never, arrivedAt: r.arrived_at ?? undefined }),
        arrivedAt: r.status === "scheduled" ? r.arrived_at : null,
        actions: allowedFlow({ status: r.status as never, arrivedAt: r.arrived_at ?? undefined, start: r.start }),
        onTheWay: r.status === "scheduled" && !r.arrived_at && Boolean(r.on_the_way_at),
        // Antes del turno: confirmó desde el recordatorio, contó cómo está, suele faltar.
        confirmed: flags.get(r.id)?.confirmed ?? false,
        intake: flags.get(r.id)?.intake ?? false,
        noShowRisk: r.status === "scheduled" && atNoShowRisk(noShows.get(r.patient_id) ?? { noShows: 0, closed: 0 }),
        deposits: pay.deposits,
        settled: pay.settled,
      };
    }),
  );

  const label = new Date(`${todayIso()}T12:00:00`).toLocaleDateString("es-AR", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  // "Klavdia resolvió": solo hechos registrados (lo que hizo el agente, confirmaciones, pre-consultas y avisos).
  const confirmed = items.filter((i) => i.confirmed).length;
  const intake = items.filter((i) => i.intake).length;
  const resolved = [
    ...(await agentActivityLines(org.id, onlyProvider, todayIso())),
    confirmed && `Confirmó ${confirmed} turno${confirmed === 1 ? "" : "s"} con el recordatorio`,
    intake && `Juntó cómo está${intake === 1 ? "" : "n"} ${intake} paciente${intake === 1 ? "" : "s"} antes de venir`,
    noticed && `Avisó cambios de horario a ${noticed} paciente${noticed === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return Response.json({ label, org: org.name.replace(/^(Consultorio|Centro Médico|Clínica)\s+/i, ""), items, resolved });
}
