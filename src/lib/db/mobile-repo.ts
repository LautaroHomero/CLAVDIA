import { getSql } from "./connection";

/*
 * Consultas propias de la app móvil: tokens de push nativo (Expo) e
 * indicaciones del paciente. Aparte de `repo.ts` para no engordarlo; mismo
 * estilo (postgres.js, filas mapeadas a mano, filtro por organización).
 */

type Row = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Tokens de push nativo
// ---------------------------------------------------------------------------

export async function saveMobilePushToken(userId: string, token: string, platform: string): Promise<void> {
  await getSql()`
    INSERT INTO mobile_push_tokens (token, user_id, platform, created_at)
    VALUES (${token}, ${userId}, ${platform.slice(0, 20)}, ${new Date().toISOString()})
    ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform`;
}

export async function deleteMobilePushToken(token: string, userId?: string): Promise<void> {
  await getSql()`
    DELETE FROM mobile_push_tokens
    WHERE token = ${token} AND (${userId ?? null}::text IS NULL OR user_id = ${userId ?? null})`;
}

export async function listMobilePushTokensForPatient(patientId: string): Promise<string[]> {
  const rows = (await getSql()`
    SELECT t.token FROM mobile_push_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE u.patient_id = ${patientId}`) as unknown as Row[];
  return rows.map((r) => r.token as string);
}

// ---------------------------------------------------------------------------
// Indicaciones del paciente: lo que el profesional le dejó (resumen de la
// consulta firmada, recetas aprobadas, órdenes de laboratorio).
// ---------------------------------------------------------------------------

export interface PatientIndication {
  id: string;
  kind: "mensaje" | "receta" | "orden" | "derivacion";
  date: string; // ISO
  organizationId: string;
  title: string;
  body: string;
}

export async function listIndicationsForPatient(patientId: string, orgIds: string[]): Promise<PatientIndication[]> {
  if (orgIds.length === 0) return [];
  const sql = getSql();
  const [msgs, rxs, labs, refs] = await Promise.all([
    sql`SELECT id, organization_id, body, sent_at FROM patient_messages
        WHERE patient_id = ${patientId} AND organization_id = ANY(${orgIds})
        ORDER BY sent_at DESC LIMIT 50`,
    sql`SELECT id, organization_id, medication, note, requested_at, decided_by FROM prescription_requests
        WHERE patient_id = ${patientId} AND organization_id = ANY(${orgIds}) AND status = 'approved'
        ORDER BY requested_at DESC LIMIT 50`,
    sql`SELECT id, organization_id, tests, indication, status, created_at FROM lab_orders
        WHERE patient_id = ${patientId} AND organization_id = ANY(${orgIds})
        ORDER BY created_at DESC LIMIT 50`,
    sql`SELECT id, organization_id, specialty, reason, urgency, created_at FROM referrals
        WHERE patient_id = ${patientId} AND organization_id = ANY(${orgIds})
        ORDER BY created_at DESC LIMIT 50`,
  ]);

  const out: PatientIndication[] = [
    ...(msgs as unknown as Row[]).map((r) => ({
      id: r.id as string,
      kind: "mensaje" as const,
      date: r.sent_at as string,
      organizationId: r.organization_id as string,
      title: "Indicaciones de tu consulta",
      body: r.body as string,
    })),
    ...(rxs as unknown as Row[]).map((r) => ({
      id: r.id as string,
      kind: "receta" as const,
      date: r.requested_at as string,
      organizationId: r.organization_id as string,
      title: `Receta · ${r.medication as string}`,
      body: [(r.note as string) ?? "", r.decided_by ? `Indicó: ${r.decided_by as string}` : ""].filter(Boolean).join("\n"),
    })),
    ...(labs as unknown as Row[]).map((r) => {
      let tests: string[] = [];
      try {
        tests = JSON.parse((r.tests as string) || "[]");
      } catch {
        tests = [];
      }
      return {
        id: r.id as string,
        kind: "orden" as const,
        date: r.created_at as string,
        organizationId: r.organization_id as string,
        title: r.status === "resulted" ? "Estudios (con resultado)" : "Orden de estudios",
        body: [tests.join(", "), (r.indication as string) ?? ""].filter(Boolean).join("\n"),
      };
    }),
    // La derivación: al paciente le llega a quién y por qué; el resumen para el colega no.
    ...(refs as unknown as Row[]).map((r) => ({
      id: r.id as string,
      kind: "derivacion" as const,
      date: r.created_at as string,
      organizationId: r.organization_id as string,
      title: `Interconsulta · ${r.specialty as string}`,
      body: [r.reason as string, r.urgency !== "normal" ? `Prioridad: ${r.urgency as string}` : ""].filter(Boolean).join("\n"),
    })),
  ];
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}
