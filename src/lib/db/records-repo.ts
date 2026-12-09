import { getSql } from "./connection";

/*
 * Documentos que salen de una consulta firmada (recetas, órdenes, interconsultas, turnos), para la
 * ficha del paciente. Aparte de `repo.ts` para no engordarlo. Quién puede verlos lo decide cada
 * endpoint; acá siempre se filtra por consultorio.
 */

type Row = Record<string, unknown>;

export interface StudyOrder {
  id: string;
  createdAt: string;
  tests: string[];
  indication: string;
  status: "ordered" | "resulted";
}

const parseList = (v: unknown): string[] => {
  try {
    const list = JSON.parse((v as string) || "[]");
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
};

/** Órdenes de estudios que este profesional le pidió al paciente en este consultorio. */
export async function listStudyOrders(patientId: string, orgId: string, providerId: string): Promise<StudyOrder[]> {
  const rows = (await getSql()`
    SELECT id, tests, indication, status, created_at FROM lab_orders
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId}
    ORDER BY created_at DESC LIMIT 100`) as unknown as Row[];
  return rows.map((r) => ({
    id: r.id as string,
    createdAt: r.created_at as string,
    tests: parseList(r.tests),
    indication: (r.indication as string) ?? "",
    status: r.status as StudyOrder["status"],
  }));
}

export interface VisitDocument {
  id: string;
  kind: "receta" | "orden" | "interconsulta" | "turno";
  title: string;
  /** Texto corto al lado del título. */
  summary: string;
  /** Lo que se despliega con "Ver". */
  detail: string[];
}

const APPOINTMENT_STATUS: Record<string, string> = {
  scheduled: "Programado",
  "in-progress": "En consulta",
  completed: "Atendido",
  cancelled: "Cancelado",
  "no-show": "Ausente",
  left: "Se fue sin ser atendido",
};

const when = (start: string) => `${start.slice(8, 10)}/${start.slice(5, 7)}/${start.slice(0, 4)} ${start.slice(11, 16)}`;

/**
 * `executed` es el registro de texto de la firma: las consultas anteriores a la columna
 * `consultation_id` de las recetas solo las identifican ahí ("Receta rx_… emitida").
 */
export async function listVisitDocuments(consultationId: string, orgId: string, executed: string[]): Promise<VisitDocument[]> {
  const rxIds = executed.flatMap((line) => line.match(/\brx_[a-z0-9-]+/i) ?? []);
  const sql = getSql();
  const [rxs, labs, refs, appts] = (await Promise.all([
    sql`SELECT id, medication, note, decided_by FROM prescription_requests
        WHERE organization_id = ${orgId} AND status = 'approved'
          AND (consultation_id = ${consultationId} OR id = ANY(${rxIds}))
        ORDER BY requested_at`,
    sql`SELECT id, tests, indication FROM lab_orders
        WHERE organization_id = ${orgId} AND consultation_id = ${consultationId} ORDER BY created_at`,
    sql`SELECT id, specialty, reason, urgency FROM referrals
        WHERE organization_id = ${orgId} AND consultation_id = ${consultationId} ORDER BY created_at`,
    sql`SELECT id, start, reason, status FROM appointments
        WHERE organization_id = ${orgId} AND source_consultation_id = ${consultationId} ORDER BY start`,
  ])) as unknown as Row[][];

  // Un turno reprogramado deja el original cancelado: se muestra el vigente.
  const active = appts.filter((a) => a.status !== "cancelled");

  return [
    ...rxs.map((r) => ({
      id: r.id as string,
      kind: "receta" as const,
      title: `Receta · ${r.medication as string}`,
      summary: "",
      detail: [(r.note as string) ?? "", r.decided_by ? `Indicó: ${r.decided_by as string}` : ""].filter(Boolean),
    })),
    ...labs.map((r) => {
      const tests = parseList(r.tests);
      return {
        id: r.id as string,
        kind: "orden" as const,
        title: "Orden · Estudios",
        summary: tests.join(", "),
        detail: [...tests, (r.indication as string) ?? ""].filter(Boolean),
      };
    }),
    ...refs.map((r) => ({
      id: r.id as string,
      kind: "interconsulta" as const,
      title: `Interconsulta · ${r.specialty as string}`,
      summary: r.urgency !== "normal" ? `prioridad ${r.urgency as string}` : "",
      detail: [r.reason as string].filter(Boolean),
    })),
    ...(active.length ? active : appts).map((r) => ({
      id: r.id as string,
      kind: "turno" as const,
      title: `Turno · ${r.reason as string}`,
      summary: when(r.start as string),
      detail: [`Estado: ${APPOINTMENT_STATUS[r.status as string] ?? (r.status as string)}`],
    })),
  ];
}

export async function linkAppointmentToConsultation(appointmentId: string, consultationId: string): Promise<void> {
  await getSql()`UPDATE appointments SET source_consultation_id = ${consultationId} WHERE id = ${appointmentId}`;
}

/** Al reprogramar, el turno nuevo hereda de qué consulta salió. */
export async function carryConsultationLink(fromId: string, toId: string): Promise<void> {
  await getSql()`
    UPDATE appointments SET source_consultation_id = (SELECT source_consultation_id FROM appointments WHERE id = ${fromId})
    WHERE id = ${toId}`;
}

export type AgentActionKind = "agent.book" | "agent.cancel" | "agent.reschedule";

export interface AgentActionRow {
  kind: AgentActionKind;
  patientId: string;
  /** Inicio del turno sobre el que actuó. */
  start: string;
}

/** Las últimas acciones del agente hechas hoy en el consultorio (o solo las de un profesional). */
export async function listAgentActions(
  orgId: string,
  providerId: string | null,
  today: string,
  timeZone: string,
): Promise<AgentActionRow[]> {
  const rows = (await getSql()`
    SELECT l.action, a.patient_id, a.start FROM audit_log l
    JOIN appointments a ON a.id = l.resource_id AND a.organization_id = l.organization_id
    WHERE l.organization_id = ${orgId} AND l.action IN ('agent.book', 'agent.cancel', 'agent.reschedule')
      AND l.at > now() - interval '2 days' AND (l.at AT TIME ZONE ${timeZone})::date = ${today}::date
      AND (${providerId}::text IS NULL OR a.provider_id = ${providerId})
    ORDER BY l.at DESC LIMIT 5`) as unknown as Row[];
  return rows.map((r) => ({ kind: r.action as AgentActionKind, patientId: r.patient_id as string, start: r.start as string }));
}
