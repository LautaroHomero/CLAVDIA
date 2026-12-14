import { getSql } from "@/lib/db/connection";
import { clientIp } from "@/lib/auth/throttle";
import type { Actor } from "@/lib/domain/types";

export type AuditAction =
  | "auth.login_ok"
  | "auth.login_failed"
  | "auth.login_locked"
  | "auth.password_changed"
  | "auth.mfa_enabled"
  | "auth.mfa_reset"
  | "auth.mfa_disabled"
  | "auth.mfa_failed"
  | "auth.mfa_recovery_used"
  | "auth.mfa_codes_regenerated"
  | "auth.logout_all"
  | "auth.contact_changed"
  | "patient.read"
  | "patient.update"
  | "patient.lookup_dni"
  | "patient.sharing"
  | "import.patients"
  | "import.undo"
  | "consultation.open"
  | "consultation.read"
  | "consultation.audio"
  | "consultation.note"
  | "consultation.sign"
  | "appointment.flow"
  | "agent.book"
  | "agent.cancel"
  | "agent.reschedule";

interface AuditEntry {
  action: AuditAction;
  actor?: Pick<Actor, "userId" | "role" | "activeOrg"> | null;
  /** Para eventos de login, donde todavía no hay Actor. */
  userId?: string;
  /** Si el actor no tiene consultorio activo (paciente), el del recurso. */
  organizationId?: string;
  resourceType?: string;
  resourceId?: string;
  patientId?: string;
  detail?: string;
  req?: Request;
}

/**
 * Anota un evento. Nunca rompe la request: si la auditoría falla se deja en el
 * log del servidor y la operación sigue (no queremos que una falla de la tabla
 * deje a un médico sin poder atender). Nunca poner datos clínicos en `detail`.
 */
export async function audit(e: AuditEntry): Promise<void> {
  try {
    await getSql()`
      INSERT INTO audit_log (user_id, role, organization_id, action, resource_type, resource_id, patient_id, ip, detail)
      VALUES (${e.actor?.userId ?? e.userId ?? null}, ${e.actor?.role ?? null}, ${e.organizationId ?? e.actor?.activeOrg?.id ?? null},
              ${e.action}, ${e.resourceType ?? null}, ${e.resourceId ?? null}, ${e.patientId ?? null},
              ${e.req ? clientIp(e.req) : null}, ${e.detail ?? null})`;
  } catch (err) {
    console.error("[audit] no se pudo registrar", e.action, err);
  }
}
