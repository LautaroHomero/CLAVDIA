import { createHash } from "node:crypto";
import type { Actor } from "./types";
import {
  ANGLES,
  STAGES,
  type Angle,
  type PhotoOwner,
  type PhotoPatch,
  type Stage,
} from "@/lib/db/progress-repo";

/*
 * Reglas de la evolución con fotos. Una foto clínica es dato sensible: la ve el profesional que
 * la sacó (en su consultorio) y el propio paciente solo si el profesional la dejó visible.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const JPEG = [0xff, 0xd8, 0xff];

const isJpeg = (b: Uint8Array) => JPEG.every((v, i) => b[i] === v);
const oneOf = <T extends string>(list: readonly T[], v: string): T | null => (list as readonly string[]).includes(v) ? (v as T) : null;
const validDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));

export interface UploadMeta {
  treatment: string;
  area: string;
  angle: Angle;
  stage: Stage;
  takenOn: string;
  sessionOn: string;
  note: string;
  width: number;
  height: number;
  visibleToPatient: boolean;
  consultationId: string | null;
  /** El profesional confirma que el paciente aceptó las fotos (se registra como consentimiento clínico). */
  consent: boolean;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

/**
 * Valida el pedido de carga (JSON). La imagen no viaja acá: se sube directo al bucket con una URL firmada
 * y después se confirma con `verifyUploadedJpeg`.
 */
export function parseUploadMeta(body: Record<string, unknown>, today: string): Parsed<UploadMeta> {
  const fail = (error: string, status = 400): Parsed<UploadMeta> => ({ ok: false, error, status });
  const str = (k: string, max: number) => (typeof body[k] === "string" ? (body[k] as string).trim().slice(0, max) : "");

  const treatment = str("treatment", 80);
  if (!treatment) return fail("Indicá el tratamiento (por ejemplo, Botox).");
  const angle = oneOf(ANGLES, str("angle", 30) || "frente");
  const stage = oneOf(STAGES, str("stage", 30) || "antes");
  if (!angle || !stage) return fail("Ángulo o momento inválido.");

  const takenOn = str("takenOn", 10) || today;
  const sessionOn = str("sessionOn", 10) || takenOn;
  if (!validDate(takenOn) || !validDate(sessionOn)) return fail("Fecha inválida.");
  if (takenOn > today) return fail("La foto no puede ser de una fecha futura.");

  const dim = (k: string) => Math.min(10_000, Math.max(0, Math.floor(Number(body[k]) || 0)));
  return {
    ok: true,
    value: {
      treatment,
      area: str("area", 120),
      angle,
      stage,
      takenOn,
      sessionOn,
      note: str("note", 500),
      width: dim("width"),
      height: dim("height"),
      visibleToPatient: body.visibleToPatient !== false,
      consultationId: str("consultationId", 60) || null,
      consent: body.consent === true,
    },
  };
}

/** Lo que subió el navegador al bucket: tiene que ser un JPEG del tamaño permitido. Devuelve su huella SHA-256. */
export function verifyUploadedJpeg(bytes: Uint8Array, max: number): Parsed<{ sha256: string }> {
  if (bytes.length === 0) return { ok: false, error: "La imagen está vacía.", status: 400 };
  if (bytes.length > max) return { ok: false, error: "La imagen es demasiado pesada.", status: 413 };
  if (!isJpeg(bytes)) return { ok: false, error: "La imagen tiene que ser JPEG.", status: 415 };
  return { ok: true, value: { sha256: createHash("sha256").update(bytes).digest("hex") } };
}

/** Sin consentimiento clínico registrado no se carga la primera foto. */
export function consentDecision(alreadyRecorded: boolean, givenNow: boolean): "ok" | "record" | "required" {
  if (alreadyRecorded) return "ok";
  return givenNow ? "record" : "required";
}

/** Edición de metadatos (no de la imagen). Devuelve solo lo que vino y es válido. */
export function parsePatch(body: Record<string, unknown>, today: string): Parsed<PhotoPatch> {
  const p: PhotoPatch = {};
  const str = (k: string, max: number) => (typeof body[k] === "string" ? (body[k] as string).trim().slice(0, max) : undefined);
  const treatment = str("treatment", 80);
  if (treatment !== undefined) {
    if (!treatment) return { ok: false, error: "El tratamiento no puede quedar vacío.", status: 400 };
    p.treatment = treatment;
  }
  const area = str("area", 120);
  if (area !== undefined) p.area = area;
  const note = str("note", 500);
  if (note !== undefined) p.note = note;
  if (body.angle !== undefined) {
    const a = oneOf(ANGLES, String(body.angle));
    if (!a) return { ok: false, error: "Ángulo inválido.", status: 400 };
    p.angle = a;
  }
  if (body.stage !== undefined) {
    const s = oneOf(STAGES, String(body.stage));
    if (!s) return { ok: false, error: "Momento inválido.", status: 400 };
    p.stage = s;
  }
  for (const k of ["takenOn", "sessionOn"] as const) {
    if (body[k] === undefined) continue;
    const v = String(body[k]);
    if (!validDate(v) || (k === "takenOn" && v > today)) return { ok: false, error: "Fecha inválida.", status: 400 };
    p[k] = v;
  }
  if (typeof body.visibleToPatient === "boolean") p.visibleToPatient = body.visibleToPatient;
  return { ok: true, value: p };
}

/** ¿Puede este actor sacar/editar/borrar fotos de este paciente? Solo el profesional que las cargó. */
export function canManagePhoto(actor: Actor, photo: Pick<PhotoOwner, "organizationId" | "providerId">): boolean {
  const org = actor.activeOrg;
  return actor.role === "medico" && !!org?.providerId && org.id === photo.organizationId && org.providerId === photo.providerId;
}

/** ¿Puede ver los píxeles? El profesional dueño, o el paciente si la foto está marcada como visible. */
export function canViewPhoto(actor: Actor, photo: Pick<PhotoOwner, "organizationId" | "providerId" | "patientId" | "visibleToPatient">): boolean {
  if (canManagePhoto(actor, photo)) return true;
  return actor.role === "paciente" && actor.patientId === photo.patientId && photo.visibleToPatient;
}
