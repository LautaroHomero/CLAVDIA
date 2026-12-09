/*
 * Lo que Klavdia hizo sola con turnos, para "Klavdia resolvió". Se anota en `audit_log` desde las
 * tools del agente: la pantalla muestra hechos registrados, no lo que el modelo dice que hizo.
 */
import { audit } from "@/lib/audit";
import { listAgentActions, type AgentActionKind, type AgentActionRow } from "@/lib/db/records-repo";
import { getPatientNames } from "@/lib/db/repo";
import { APP_TIMEZONE } from "./clock";
import type { Actor, Appointment } from "./types";

export async function recordAgentAction(kind: AgentActionKind, actor: Actor | undefined, appt: Appointment): Promise<void> {
  await audit({
    action: kind,
    actor,
    // El paciente no tiene consultorio activo: el que vale es el del turno.
    organizationId: appt.organizationId,
    resourceType: "appointment",
    resourceId: appt.id,
    patientId: appt.patientId,
  });
}

/** "el martes 16:30"; a más de una semana, "el martes 14/12 16:30". */
export function whenLabel(start: string, today: string): string {
  const day = start.slice(0, 10);
  const time = start.slice(11, 16);
  if (day === today) return `hoy ${time}`;
  const weekday = new Date(`${day}T12:00:00`).toLocaleDateString("es-AR", { weekday: "long" });
  const near = Math.abs(Date.parse(day) - Date.parse(today)) < 7 * 86_400_000;
  return `el ${weekday} ${near ? "" : `${day.slice(8, 10)}/${day.slice(5, 7)} `}${time}`;
}

export function agentActionLine(a: Pick<AgentActionRow, "kind" | "start">, name: string, today: string): string {
  const when = whenLabel(a.start, today);
  if (a.kind === "agent.book") return `Reservó a ${name} ${when}`;
  if (a.kind === "agent.reschedule") return `Reprogramó a ${name} para ${when}`;
  // "de el martes" → "del martes".
  return `Canceló el turno de ${name} ${when.startsWith("el ") ? `del ${when.slice(3)}` : `de ${when}`}`;
}

export async function agentActivityLines(orgId: string, providerId: string | null, today: string): Promise<string[]> {
  const rows = await listAgentActions(orgId, providerId, today, APP_TIMEZONE);
  if (!rows.length) return [];
  const patients = await getPatientNames(rows.map((r) => r.patientId));
  return [...new Set(rows.map((r) => agentActionLine(r, patients.get(r.patientId)?.fullName ?? "un paciente", today)))];
}
