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
  /** Profesional que la emitió (null en registros anteriores que no lo guardaron). */
  provider: string | null;
  title: string;
  body: string;
}

export async function listIndicationsForPatient(patientId: string, orgIds: string[]): Promise<PatientIndication[]> {
  if (orgIds.length === 0) return [];
  const sql = getSql();
  const [msgs, rxs, labs, refs] = await Promise.all([
    sql`SELECT m.id, m.organization_id, m.body, m.sent_at, pr.name AS provider FROM patient_messages m
        LEFT JOIN providers pr ON pr.id = m.provider_id
        WHERE m.patient_id = ${patientId} AND m.organization_id = ANY(${orgIds})
        ORDER BY m.sent_at DESC LIMIT 50`,
    sql`SELECT x.id, x.organization_id, x.medication, x.note, x.requested_at, x.decided_by, pr.name AS provider FROM prescription_requests x
        LEFT JOIN providers pr ON pr.id = x.provider_id
        WHERE x.patient_id = ${patientId} AND x.organization_id = ANY(${orgIds}) AND x.status = 'approved'
        ORDER BY x.requested_at DESC LIMIT 50`,
    sql`SELECT o.id, o.organization_id, o.tests, o.indication, o.status, o.created_at, pr.name AS provider FROM lab_orders o
        LEFT JOIN providers pr ON pr.id = o.provider_id
        WHERE o.patient_id = ${patientId} AND o.organization_id = ANY(${orgIds})
        ORDER BY o.created_at DESC LIMIT 50`,
    sql`SELECT f.id, f.organization_id, f.specialty, f.reason, f.urgency, f.created_at, pr.name AS provider FROM referrals f
        LEFT JOIN providers pr ON pr.id = f.from_provider_id
        WHERE f.patient_id = ${patientId} AND f.organization_id = ANY(${orgIds})
        ORDER BY f.created_at DESC LIMIT 50`,
  ]);

  const out: PatientIndication[] = [
    ...(msgs as unknown as Row[]).map((r) => ({
      id: r.id as string,
      kind: "mensaje" as const,
      date: r.sent_at as string,
      organizationId: r.organization_id as string,
      provider: (r.provider as string | null) ?? null,
      title: "Indicaciones de tu consulta",
      body: r.body as string,
    })),
    ...(rxs as unknown as Row[]).map((r) => ({
      id: r.id as string,
      kind: "receta" as const,
      date: r.requested_at as string,
      organizationId: r.organization_id as string,
      provider: (r.provider as string | null) ?? (r.decided_by as string | null) ?? null,
      title: `Receta · ${r.medication as string}`,
      body: (r.note as string) ?? "",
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
        provider: (r.provider as string | null) ?? null,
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
      provider: (r.provider as string | null) ?? null,
      title: `Interconsulta · ${r.specialty as string}`,
      body: [r.reason as string, r.urgency !== "normal" ? `Prioridad: ${r.urgency as string}` : ""].filter(Boolean).join("\n"),
    })),
  ];
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}
