import type { Actor } from "./types";
import {
  ANGLES,
  MAX_PHOTO_BYTES,
  MAX_THUMB_BYTES,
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
const text = (v: FormDataEntryValue | null, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const oneOf = <T extends string>(list: readonly T[], v: string): T | null => (list as readonly string[]).includes(v) ? (v as T) : null;
const validDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));

export interface ParsedUpload {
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
  data: Buffer;
  thumb: Buffer;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

/** Valida el formulario de carga: la imagen ya viene reducida (JPEG) desde el navegador. */
export async function parseUpload(form: FormData, today: string): Promise<Parsed<ParsedUpload>> {
  const fail = (error: string, status = 400): Parsed<ParsedUpload> => ({ ok: false, error, status });

  const treatment = text(form.get("treatment"), 80);
  if (!treatment) return fail("Indicá el tratamiento (por ejemplo, Botox).");
  const angle = oneOf(ANGLES, text(form.get("angle"), 30) || "frente");
  const stage = oneOf(STAGES, text(form.get("stage"), 30) || "antes");
  if (!angle || !stage) return fail("Ángulo o momento inválido.");

  const takenOn = text(form.get("takenOn"), 10) || today;
  const sessionOn = text(form.get("sessionOn"), 10) || takenOn;
  if (!validDate(takenOn) || !validDate(sessionOn)) return fail("Fecha inválida.");
  if (takenOn > today) return fail("La foto no puede ser de una fecha futura.");

  const full = form.get("image");
  const thumb = form.get("thumb");
  if (!(full instanceof Blob) || !(thumb instanceof Blob)) return fail("Falta la imagen.");
  if (full.size === 0 || thumb.size === 0) return fail("La imagen está vacía.");
  if (full.size > MAX_PHOTO_BYTES || thumb.size > MAX_THUMB_BYTES) return fail("La imagen es demasiado pesada.", 413);
  const data = Buffer.from(await full.arrayBuffer());
  const thumbBuf = Buffer.from(await thumb.arrayBuffer());
  if (!isJpeg(data) || !isJpeg(thumbBuf)) return fail("La imagen tiene que ser JPEG.", 415);

  const dim = (k: string) => Math.min(10_000, Math.max(0, Math.floor(Number(form.get(k)) || 0)));
  return {
    ok: true,
    value: {
      treatment,
      area: text(form.get("area"), 120),
      angle,
      stage,
      takenOn,
      sessionOn,
      note: text(form.get("note"), 500),
      width: dim("width"),
      height: dim("height"),
      visibleToPatient: form.get("visibleToPatient") !== "false",
      data,
      thumb: thumbBuf,
    },
  };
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
export function canViewPhoto(actor: Actor, photo: PhotoOwner): boolean {
  if (canManagePhoto(actor, photo)) return true;
  return actor.role === "paciente" && actor.patientId === photo.patientId && photo.visibleToPatient;
}
