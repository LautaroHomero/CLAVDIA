import { actorFromRequest } from "@/lib/auth/actor";
import { DEMO_TODAY } from "@/lib/domain/clock";
import { closeStaleAppointments, getPatientNames, getProviderNames, providerAgenda } from "@/lib/db/repo";
import { getSql } from "@/lib/db/connection";
import { allowedFlow, flowState } from "@/lib/domain/scheduling";

type Tone = "done" | "live" | "late" | "idle" | "wait";

/** "Hoy · consultorio" del panel derecho: turnos del día (médico: los suyos). */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "No autenticado." }, { status: 401 });
  const org = actor.activeOrg;
  if (actor.role === "paciente" || !org) return Response.json({ error: "Solo para el equipo." }, { status: 403 });

  await closeStaleAppointments();
  const onlyProvider = actor.role === "medico" ? org.providerId ?? null : null;
  const rows = (await getSql()`
    SELECT id, patient_id, provider_id, start, status, started_at, arrived_at FROM appointments
    WHERE organization_id = ${org.id} AND substr(start, 1, 10) = ${DEMO_TODAY} AND status <> 'cancelled'
      AND (${onlyProvider}::text IS NULL OR provider_id = ${onlyProvider})
    ORDER BY start`) as unknown as { id: string; patient_id: string; provider_id: string; start: string; status: string; started_at: string | null; arrived_at: string | null }[];

  const agendas = new Map<string, Awaited<ReturnType<typeof providerAgenda>>>();
  // Agendas, pacientes y profesionales en paralelo / en bloque.
  const [agendaList, patients, provNames] = await Promise.all([
    Promise.all([...new Set(rows.map((r) => r.provider_id))].map(async (pid) => [pid, await providerAgenda(pid, DEMO_TODAY)] as const)),
    getPatientNames(rows.map((r) => r.patient_id)),
    getProviderNames(rows.map((r) => r.provider_id)),
  ]);
  for (const [pid, ag] of agendaList) agendas.set(pid, ag);

  const items = await Promise.all(
    rows.map(async (r) => {
      const patient = patients.get(r.patient_id);
      const provider = { name: provNames.get(r.provider_id) ?? "" };
      const ag = agendas.get(r.provider_id);
      const entry = ag && [ag.inAttention, ag.next, ...ag.upcoming].find((e) => e?.appointmentId === r.id);
      let status = "—";
      let tone: Tone = "idle";
      if (r.status === "completed") [status, tone] = ["Atendido", "done"];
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
        estimated: r.status === "scheduled" && entry && entry.delayMinutes >= 5 ? entry.estimated : null,
        who: onlyProvider ? patient?.fullName ?? "" : `${patient?.fullName ?? ""} · ${shortDoc}`,
        status,
        tone,
        // Estado de recepción, desde cuándo espera, y a qué estados se puede pasar (la pantalla no repite reglas).
        flow: flowState({ status: r.status as never, arrivedAt: r.arrived_at ?? undefined }),
        arrivedAt: r.status === "scheduled" ? r.arrived_at : null,
        actions: allowedFlow({ status: r.status as never, arrivedAt: r.arrived_at ?? undefined, start: r.start }),
      };
    }),
  );

  const label = new Date(`${DEMO_TODAY}T12:00:00`).toLocaleDateString("es-AR", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return Response.json({ label, org: org.name.replace(/^(Consultorio|Centro Médico|Clínica)\s+/i, ""), items });
}
