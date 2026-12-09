import { randomUUID } from "node:crypto";
import { getSql } from "./connection";

/*
 * Evolución con fotos (antes / después). Los bytes de la imagen nunca viajan en los listados: se
 * piden de a una por `/api/progress/[id]`. Quién puede verlas lo decide cada endpoint; acá siempre
 * se filtra por consultorio / paciente.
 */

type Row = Record<string, unknown>;

import { ANGLES, STAGES, type Angle, type Stage } from "@/lib/progress-labels";

export { ANGLES, STAGES };
export type { Angle, Stage };

/** Tope por imagen ya reducida en el navegador (~1600 px JPEG pesa 200–500 KB). */
export const MAX_PHOTO_BYTES = 2_000_000;
export const MAX_THUMB_BYTES = 200_000;

export interface ProgressPhoto {
  id: string;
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
  createdAt: string;
}

const COLS = `id, treatment, area, angle, stage, taken_on, session_on, note, width, height, visible_to_patient, created_at`;

const toPhoto = (r: Row): ProgressPhoto => ({
  id: r.id as string,
  treatment: r.treatment as string,
  area: r.area as string,
  angle: r.angle as Angle,
  stage: r.stage as Stage,
  takenOn: r.taken_on as string,
  sessionOn: r.session_on as string,
  note: r.note as string,
  width: r.width as number,
  height: r.height as number,
  visibleToPatient: r.visible_to_patient as boolean,
  createdAt: r.created_at as string,
});

/** Fotos de un paciente que sacó este profesional en este consultorio. */
export async function listProgressPhotos(patientId: string, orgId: string, providerId: string): Promise<ProgressPhoto[]> {
  const rows = (await getSql()`
    SELECT ${getSql().unsafe(COLS)} FROM progress_photos
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId} AND deleted_at IS NULL
    ORDER BY taken_on, created_at LIMIT 500`) as unknown as Row[];
  return rows.map(toPhoto);
}

export interface PatientProgressPhoto extends ProgressPhoto {
  professional: string;
  organization: string;
}

/** Lo que el paciente ve de su propia evolución: solo lo que el profesional marcó como visible. */
export async function listPhotosForPatient(patientId: string): Promise<PatientProgressPhoto[]> {
  const rows = (await getSql()`
    SELECT p.id, p.treatment, p.area, p.angle, p.stage, p.taken_on, p.session_on, p.note, p.width, p.height,
           p.visible_to_patient, p.created_at, pr.name AS provider_name, o.name AS org_name
    FROM progress_photos p
    JOIN providers pr ON pr.id = p.provider_id
    JOIN organizations o ON o.id = p.organization_id
    WHERE p.patient_id = ${patientId} AND p.visible_to_patient AND p.deleted_at IS NULL
    ORDER BY p.taken_on, p.created_at LIMIT 500`) as unknown as Row[];
  return rows.map((r) => ({ ...toPhoto(r), professional: r.provider_name as string, organization: r.org_name as string }));
}

export interface NewProgressPhoto {
  organizationId: string;
  patientId: string;
  providerId: string;
  createdBy: string;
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
  createdAt: string;
}

export async function addProgressPhoto(p: NewProgressPhoto): Promise<ProgressPhoto> {
  const id = `ph_${randomUUID().slice(0, 8)}`;
  const rows = (await getSql()`
    INSERT INTO progress_photos (id, organization_id, patient_id, provider_id, treatment, area, angle, stage, taken_on, session_on,
                                 note, width, height, data, thumb, visible_to_patient, created_by, created_at)
    VALUES (${id}, ${p.organizationId}, ${p.patientId}, ${p.providerId}, ${p.treatment}, ${p.area}, ${p.angle}, ${p.stage},
            ${p.takenOn}, ${p.sessionOn}, ${p.note}, ${p.width}, ${p.height}, ${p.data}, ${p.thumb}, ${p.visibleToPatient},
            ${p.createdBy}, ${p.createdAt})
    RETURNING ${getSql().unsafe(COLS)}`) as unknown as Row[];
  return toPhoto(rows[0]);
}

export interface PhotoOwner {
  id: string;
  organizationId: string;
  patientId: string;
  providerId: string;
  visibleToPatient: boolean;
}

/** Solo metadatos de pertenencia, para decidir permisos antes de leer o tocar la foto. */
export async function getPhotoOwner(id: string): Promise<PhotoOwner | null> {
  const rows = (await getSql()`
    SELECT id, organization_id, patient_id, provider_id, visible_to_patient FROM progress_photos
    WHERE id = ${id} AND deleted_at IS NULL`) as unknown as Row[];
  const r = rows[0];
  return r
    ? {
        id: r.id as string,
        organizationId: r.organization_id as string,
        patientId: r.patient_id as string,
        providerId: r.provider_id as string,
        visibleToPatient: r.visible_to_patient as boolean,
      }
    : null;
}

export async function getPhotoBytes(id: string, size: "thumb" | "full"): Promise<{ bytes: Buffer; mime: string } | null> {
  const rows = (await getSql()`
    SELECT mime, ${getSql().unsafe(size === "thumb" ? "thumb" : "data")} AS bytes FROM progress_photos
    WHERE id = ${id} AND deleted_at IS NULL`) as unknown as Row[];
  return rows[0] ? { bytes: rows[0].bytes as Buffer, mime: rows[0].mime as string } : null;
}

export interface PhotoPatch {
  treatment?: string;
  area?: string;
  angle?: Angle;
  stage?: Stage;
  takenOn?: string;
  sessionOn?: string;
  note?: string;
  visibleToPatient?: boolean;
}

export async function updateProgressPhoto(id: string, p: PhotoPatch): Promise<void> {
  await getSql()`
    UPDATE progress_photos SET
      treatment = COALESCE(${p.treatment ?? null}, treatment),
      area = COALESCE(${p.area ?? null}, area),
      angle = COALESCE(${p.angle ?? null}, angle),
      stage = COALESCE(${p.stage ?? null}, stage),
      taken_on = COALESCE(${p.takenOn ?? null}, taken_on),
      session_on = COALESCE(${p.sessionOn ?? null}, session_on),
      note = COALESCE(${p.note ?? null}, note),
      visible_to_patient = COALESCE(${p.visibleToPatient ?? null}, visible_to_patient)
    WHERE id = ${id} AND deleted_at IS NULL`;
}

export async function deleteProgressPhoto(id: string, at: string): Promise<void> {
  await getSql()`UPDATE progress_photos SET deleted_at = ${at}, data = ''::bytea, thumb = ''::bytea WHERE id = ${id}`;
}
