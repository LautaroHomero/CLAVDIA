/*
 * Compartir fotos de evolución con el paciente por un enlace. Opt-in por foto (el profesional elige cuáles),
 * con vencimiento, revocable y con marca de agua. El paciente ve SOLO esas fotos: nunca notas, medidas ni la
 * evaluación del profesional.
 */

export const SHARE_DAYS = [1, 7, 30] as const;
export const DEFAULT_SHARE_DAYS = 7;
export const MAX_SHARE_PHOTOS = 12;

export interface ShareRequest {
  photoIds: string[];
  days: number;
  caseId: string | null;
  /** El profesional confirma que el paciente aceptó que se le compartan las fotos (consentimiento `compartir_paciente`). */
  consent: boolean;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

export function parseShareRequest(body: Record<string, unknown>): Parsed<ShareRequest> {
  const ids = Array.isArray(body.photoIds) ? [...new Set(body.photoIds.filter((v): v is string => typeof v === "string" && /^ph_[\w-]{1,40}$/.test(v)))] : [];
  if (ids.length === 0) return { ok: false, error: "Elegí al menos una foto para compartir.", status: 400 };
  if (ids.length > MAX_SHARE_PHOTOS) return { ok: false, error: `Se pueden compartir hasta ${MAX_SHARE_PHOTOS} fotos por enlace.`, status: 400 };
  const days = body.days === undefined ? DEFAULT_SHARE_DAYS : Number(body.days);
  if (!(SHARE_DAYS as readonly number[]).includes(days)) return { ok: false, error: "El enlace puede durar 1, 7 o 30 días.", status: 400 };
  const caseId = typeof body.caseId === "string" && /^pc_[\w-]{1,40}$/.test(body.caseId) ? body.caseId : null;
  return { ok: true, value: { photoIds: ids, days, caseId, consent: body.consent === true } };
}

export const shareExpiry = (nowMs: number, days: number) => new Date(nowMs + days * 86_400_000).toISOString();

/** ¿Se puede abrir? Ni revocado ni vencido. */
export function shareUsable(share: { revokedAt: string | null; expiresAt: string }, nowIso: string): boolean {
  return !share.revokedAt && share.expiresAt > nowIso;
}

/** Texto de la marca de agua (se dibuja con una fuente propia: no depende de las del servidor). */
export function watermarkText(organization: string, expiresAt: string): string {
  const d = `${expiresAt.slice(8, 10)}/${expiresAt.slice(5, 7)}/${expiresAt.slice(0, 4)}`;
  return `KLAVDIA - ${organization} - SOLO PARA EL PACIENTE - VENCE ${d}`;
}
