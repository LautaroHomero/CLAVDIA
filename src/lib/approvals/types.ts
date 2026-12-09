export type RiskLevel = "bajo" | "medio" | "alto";

export type HumanRequestKind = "approval" | "input";

/** What the workflow is waiting on. Surfaced in the UI. */
export interface PendingHumanRequest {
  /** Hook token — equals the agent tool call id. */
  token: string;
  /** The organization this request belongs to. */
  organizationId: string;
  /** Workflow run this request belongs to. */
  runId: string;
  kind: HumanRequestKind;
  /** Short action label, e.g. "Renovación de receta". */
  action: string;
  /** Full context written by the agent for the human reviewer. */
  summary: string;
  /** Optional structured extra detail. */
  details?: string;
  riskLevel?: RiskLevel;
  patientName?: string;
  /** Qué se aprueba (id del paciente de una receta, de la factura de un reembolso). Lo valida consumeApproval. */
  subjectId?: string;
  /** For input requests: the concrete question. */
  question?: string;
  /** Name of the person whose chat triggered this (e.g. "Recepción (Sofía)"). */
  requestedBy?: string;
  createdAt: string;
  /** Where the notification was delivered. */
  channels: "in-app"[];
}

/** Payload sent back to resume the workflow. */
export interface HumanResponse {
  /** For approval requests. */
  approved?: boolean;
  /** For input requests. */
  answer?: string;
  /** Free-text note from the reviewer (reason for rejection, extra instruction). */
  note?: string;
  /** Display name / channel of whoever responded. */
  respondedBy?: string;
  /** Set when the workflow resolved the request itself (timeout). */
  timedOut?: boolean;
  /** Quién respondió desde la app (lo pone el servidor, no el modelo): se usa para validar aprobaciones. */
  responderUserId?: string;
  responderRole?: string;
  responderIsAdmin?: boolean;
  /** Cuándo una herramienta usó esta aprobación (una aprobación sirve una sola vez). */
  usedAt?: string;
}
