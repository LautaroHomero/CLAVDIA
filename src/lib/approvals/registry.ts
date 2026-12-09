import { getSql } from "@/lib/db/connection";
import type { HumanResponse, PendingHumanRequest } from "./types";

/**
 * The human-in-the-loop request queue, stored in Postgres so it is a single
 * source of truth shared by the workflow steps, the web UI
 * (an in-memory map would not survive the workflow's per-step
 * route isolation).
 */

type Row = Record<string, unknown>;

function toPending(r: Row): PendingHumanRequest {
  return {
    token: r.token as string,
    organizationId: r.organization_id as string,
    runId: r.run_id as string,
    kind: r.kind as PendingHumanRequest["kind"],
    action: r.action as string,
    summary: r.summary as string,
    details: (r.details as string) ?? undefined,
    riskLevel: (r.risk_level as PendingHumanRequest["riskLevel"]) ?? undefined,
    patientName: (r.patient_name as string) ?? undefined,
    subjectId: (r.subject_id as string) ?? undefined,
    question: (r.question as string) ?? undefined,
    requestedBy: (r.requested_by as string) ?? undefined,
    createdAt: r.created_at as string,
    channels: JSON.parse((r.channels as string) || "[]"),
  };
}

export async function addPendingRequest(req: PendingHumanRequest): Promise<void> {
  await getSql()`
    INSERT INTO pending_requests
      (token, organization_id, run_id, kind, action, summary, details, risk_level, patient_name, subject_id,
       question, requested_by, created_at, channels, status)
    VALUES
      (${req.token}, ${req.organizationId}, ${req.runId}, ${req.kind}, ${req.action}, ${req.summary},
       ${req.details ?? null}, ${req.riskLevel ?? null}, ${req.patientName ?? null}, ${req.subjectId ?? null}, ${req.question ?? null},
       ${req.requestedBy ?? null}, ${req.createdAt}, ${JSON.stringify(req.channels)},
       'open')
    ON CONFLICT (token) DO UPDATE SET
      organization_id = EXCLUDED.organization_id, run_id = EXCLUDED.run_id, kind = EXCLUDED.kind,
      action = EXCLUDED.action, summary = EXCLUDED.summary, details = EXCLUDED.details,
      risk_level = EXCLUDED.risk_level, patient_name = EXCLUDED.patient_name, subject_id = EXCLUDED.subject_id,
      question = EXCLUDED.question,
      requested_by = EXCLUDED.requested_by, created_at = EXCLUDED.created_at, channels = EXCLUDED.channels,
      status = 'open'`;
}

export async function getPendingRequest(token: string): Promise<PendingHumanRequest | undefined> {
  const [r] = (await getSql()`
    SELECT * FROM pending_requests WHERE token = ${token} AND status = 'open'`) as unknown as Row[];
  return r ? toPending(r) : undefined;
}

export async function listPendingRequests(orgId?: string): Promise<PendingHumanRequest[]> {
  const sql = getSql();
  const rows = orgId
    ? ((await sql`SELECT * FROM pending_requests WHERE status = 'open' AND organization_id = ${orgId} ORDER BY created_at`) as unknown as Row[])
    : ((await sql`SELECT * FROM pending_requests WHERE status = 'open' ORDER BY created_at`) as unknown as Row[]);
  return rows.map(toPending);
}

/** Mark a request resolved (called after the hook is resumed). */
export async function resolvePendingRequest(token: string, response: HumanResponse): Promise<void> {
  await getSql()`
    UPDATE pending_requests
    SET status = 'resolved', resolved_by = ${response.respondedBy ?? null},
        resolved_at = ${new Date().toISOString()}, response = ${JSON.stringify(response)}
    WHERE token = ${token}`;
}

/**
 * Valida y "gasta" una aprobación ya resuelta: tiene que ser de este consultorio, estar
 * aprobada, ser reciente y no haberse usado antes. Lo chequea el servidor — no alcanza con
 * que el modelo diga quién aprobó.
 */
export async function consumeApproval(
  token: string | undefined,
  orgId: string,
  /** Id de lo que se va a ejecutar: tiene que ser lo mismo que se aprobó. */
  subjectId: string,
  maxAgeHours = 24,
): Promise<{ ok: true; response: HumanResponse } | { ok: false; error: string }> {
  if (!token) return { ok: false, error: "Falta la aprobación: pedila con requestHumanApproval y pasá su approvalToken." };
  const [r] = (await getSql()`
    SELECT organization_id, kind, status, resolved_at, response, subject_id FROM pending_requests WHERE token = ${token}`) as unknown as Row[];
  if (!r || r.organization_id !== orgId || r.kind !== "approval") return { ok: false, error: "Esa aprobación no existe en este consultorio." };
  if (r.subject_id !== subjectId) {
    return {
      ok: false,
      error: "Esa aprobación es para otro paciente o factura. Pedí una nueva con requestHumanApproval indicando subjectId.",
    };
  }
  if (r.status !== "resolved" || !r.response) return { ok: false, error: "Esa aprobación todavía no fue respondida." };
  const raw = r.response as string;
  const response = JSON.parse(raw) as HumanResponse;
  if (!response.approved) return { ok: false, error: "Ese pedido fue rechazado." };
  if (response.usedAt) return { ok: false, error: "Esa aprobación ya se usó. Pedí una nueva." };
  const age = Date.now() - new Date(r.resolved_at as string).getTime();
  if (!(age >= 0 && age < maxAgeHours * 3_600_000)) return { ok: false, error: "Esa aprobación venció. Pedí una nueva." };
  const used = JSON.stringify({ ...response, usedAt: new Date().toISOString() });
  // Condicional sobre el valor leído: dos usos simultáneos no pasan los dos.
  const done = (await getSql()`
    UPDATE pending_requests SET response = ${used} WHERE token = ${token} AND response = ${raw} RETURNING token`) as unknown as Row[];
  if (done.length === 0) return { ok: false, error: "Esa aprobación ya se usó. Pedí una nueva." };
  return { ok: true, response };
}

/** Back-compat alias used by the workflow's finalize step. */
export async function removePendingRequest(token: string): Promise<void> {
  await getSql()`
    UPDATE pending_requests SET status = 'resolved', resolved_at = ${new Date().toISOString()}
    WHERE token = ${token} AND status = 'open'`;
}
