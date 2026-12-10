import { randomUUID } from "node:crypto";
import { photoPaths } from "@/lib/storage/progress-storage";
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
  caseId: string | null;
  /** La consulta en la que se sacó, si se sacó durante una. */
  consultationId: string | null;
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

const COLS = `id, case_id, consultation_id, treatment, area, angle, stage, taken_on, session_on, note, width, height, visible_to_patient, created_at`;

const toPhoto = (r: Row): ProgressPhoto => ({
  id: r.id as string,
  caseId: (r.case_id as string | null) ?? null,
  consultationId: (r.consultation_id as string | null) ?? null,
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
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId} AND deleted_at IS NULL AND uploaded_at IS NOT NULL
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
    SELECT p.id, p.case_id, p.treatment, p.area, p.angle, p.stage, p.taken_on, p.session_on, p.note, p.width, p.height,
           p.visible_to_patient, p.created_at, pr.name AS provider_name, o.name AS org_name
    FROM progress_photos p
    JOIN providers pr ON pr.id = p.provider_id
    JOIN organizations o ON o.id = p.organization_id
    WHERE p.patient_id = ${patientId} AND p.visible_to_patient AND p.deleted_at IS NULL AND p.uploaded_at IS NOT NULL
    ORDER BY p.taken_on, p.created_at LIMIT 500`) as unknown as Row[];
  return rows.map((r) => ({ ...toPhoto(r), professional: r.provider_name as string, organization: r.org_name as string }));
}

export interface NewProgressPhoto {
  organizationId: string;
  patientId: string;
  providerId: string;
  caseId: string;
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
  consultationId: string | null;
  createdAt: string;
}

/** Crea la fila de la foto con sus rutas en el bucket; queda "pendiente" (sin `uploaded_at`) hasta confirmar la subida. */
export async function addPendingPhoto(p: NewProgressPhoto): Promise<{ photo: ProgressPhoto; paths: { full: string; thumb: string } }> {
  const id = `ph_${randomUUID().slice(0, 8)}`;
  const paths = photoPaths(p.organizationId, p.patientId, id);
  const rows = (await getSql()`
    INSERT INTO progress_photos (id, organization_id, patient_id, provider_id, case_id, consultation_id, treatment, area, angle, stage,
                                 taken_on, session_on, note, width, height, storage_path, thumb_path, visible_to_patient, created_by, created_at)
    VALUES (${id}, ${p.organizationId}, ${p.patientId}, ${p.providerId}, ${p.caseId}, ${p.consultationId}, ${p.treatment}, ${p.area},
            ${p.angle}, ${p.stage}, ${p.takenOn}, ${p.sessionOn}, ${p.note}, ${p.width}, ${p.height}, ${paths.full}, ${paths.thumb},
            ${p.visibleToPatient}, ${p.createdBy}, ${p.createdAt})
    RETURNING ${getSql().unsafe(COLS)}`) as unknown as Row[];
  return { photo: toPhoto(rows[0]), paths };
}

/** La subida se verificó (JPEG, tamaño, huella): la foto pasa a verse. */
export async function confirmPhotoUpload(id: string, sha256: string, at: string): Promise<void> {
  await getSql()`UPDATE progress_photos SET sha256 = ${sha256}, uploaded_at = ${at} WHERE id = ${id} AND deleted_at IS NULL`;
}

// ── Seguimientos ──

export interface ProgressCase {
  id: string;
  treatment: string;
  area: string;
  startedOn: string;
  status: string;
}

/** El seguimiento abierto de este tratamiento para este profesional, o uno nuevo. */
export async function findOrCreateCase(c: {
  organizationId: string;
  patientId: string;
  providerId: string;
  treatment: string;
  area: string;
  startedOn: string;
  createdAt: string;
}): Promise<string> {
  const sql = getSql();
  const found = (await sql`
    SELECT id FROM progress_cases
    WHERE organization_id = ${c.organizationId} AND patient_id = ${c.patientId} AND provider_id = ${c.providerId}
      AND lower(treatment) = lower(${c.treatment}) AND status = 'abierto'
    ORDER BY created_at LIMIT 1`) as unknown as Row[];
  if (found[0]) return found[0].id as string;
  const id = `pc_${randomUUID().slice(0, 8)}`;
  await sql`
    INSERT INTO progress_cases (id, organization_id, patient_id, provider_id, treatment, area, started_on, status, created_at)
    VALUES (${id}, ${c.organizationId}, ${c.patientId}, ${c.providerId}, ${c.treatment}, ${c.area}, ${c.startedOn}, 'abierto', ${c.createdAt})`;
  return id;
}

// ── Consentimiento ──

export type ConsentScope = "clinico" | "compartir_paciente" | "marketing";

export async function hasPhotoConsent(patientId: string, orgId: string, scope: ConsentScope = "clinico"): Promise<boolean> {
  const rows = (await getSql()`
    SELECT 1 FROM photo_consents
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND scope = ${scope} AND revoked_at IS NULL LIMIT 1`) as unknown as Row[];
  return rows.length > 0;
}

export async function recordPhotoConsent(c: { patientId: string; organizationId: string; scope: ConsentScope; recordedBy: string; at: string }): Promise<void> {
  await getSql()`
    INSERT INTO photo_consents (id, organization_id, patient_id, scope, given_at, recorded_by)
    VALUES (${`pcn_${randomUUID().slice(0, 8)}`}, ${c.organizationId}, ${c.patientId}, ${c.scope}, ${c.at}, ${c.recordedBy})`;
}

export interface PhotoOwner {
  id: string;
  organizationId: string;
  patientId: string;
  providerId: string;
  visibleToPatient: boolean;
  uploaded: boolean;
  width: number;
  height: number;
  storagePath: string | null;
  thumbPath: string | null;
  treatment: string;
}

/** Solo metadatos de pertenencia, para decidir permisos antes de leer o tocar la foto. */
export async function getPhotoOwner(id: string): Promise<PhotoOwner | null> {
  const rows = (await getSql()`
    SELECT id, organization_id, patient_id, provider_id, visible_to_patient, uploaded_at, storage_path, thumb_path, treatment, width, height FROM progress_photos
    WHERE id = ${id} AND deleted_at IS NULL`) as unknown as Row[];
  const r = rows[0];
  return r
    ? {
        id: r.id as string,
        organizationId: r.organization_id as string,
        patientId: r.patient_id as string,
        providerId: r.provider_id as string,
        visibleToPatient: r.visible_to_patient as boolean,
        uploaded: !!r.uploaded_at,
        width: r.width as number,
        height: r.height as number,
        storagePath: (r.storage_path as string | null) ?? null,
        thumbPath: (r.thumb_path as string | null) ?? null,
        treatment: r.treatment as string,
      }
    : null;
}

export interface PhotoFile {
  mime: string;
  /** Ruta en el bucket (fotos nuevas). */
  path: string | null;
  /** Bytes en la base (fotos anteriores a Storage, hasta que se migren). */
  bytes: Buffer | null;
}

export async function getPhotoFile(id: string, size: "thumb" | "full"): Promise<PhotoFile | null> {
  const rows = (await getSql()`
    SELECT mime, storage_path, thumb_path, data, thumb FROM progress_photos
    WHERE id = ${id} AND deleted_at IS NULL AND uploaded_at IS NOT NULL`) as unknown as Row[];
  const r = rows[0];
  if (!r) return null;
  const path = ((size === "thumb" ? r.thumb_path : r.storage_path) as string | null) ?? null;
  const bytes = ((size === "thumb" ? r.thumb : r.data) as Buffer | null) ?? null;
  if (!path && !bytes?.length) return null;
  return { mime: r.mime as string, path, bytes: path ? null : bytes };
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
  caseId?: string;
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
      visible_to_patient = COALESCE(${p.visibleToPatient ?? null}, visible_to_patient),
      case_id = COALESCE(${p.caseId ?? null}, case_id)
    WHERE id = ${id} AND deleted_at IS NULL`;
}

export async function deleteProgressPhoto(id: string, at: string): Promise<void> {
  await getSql()`UPDATE progress_photos SET deleted_at = ${at}, data = NULL, thumb = NULL WHERE id = ${id}`;
}

/** La consulta abierta (sin firmar) de este paciente con este profesional, si hay una. */
export async function openConsultationId(patientId: string, orgId: string, providerId: string): Promise<string | null> {
  const rows = (await getSql()`
    SELECT id FROM consultations
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId} AND status = 'draft'
    ORDER BY created_at DESC LIMIT 1`) as unknown as Row[];
  return (rows[0]?.id as string | undefined) ?? null;
}

/** La última foto subida de este seguimiento con el mismo ángulo (o, si no hay, la última a secas): sirve de contorno. */
export async function latestReferencePhoto(caseId: string, angle: string): Promise<string | null> {
  const rows = (await getSql()`
    SELECT id FROM progress_photos
    WHERE case_id = ${caseId} AND deleted_at IS NULL AND uploaded_at IS NOT NULL
    ORDER BY (angle = ${angle}) DESC, taken_on DESC, created_at DESC LIMIT 1`) as unknown as Row[];
  return (rows[0]?.id as string | undefined) ?? null;
}

/** Busca el seguimiento abierto sin crearlo (para el contorno de la cámara). */
export async function findOpenCase(orgId: string, patientId: string, providerId: string, treatment: string): Promise<string | null> {
  const rows = (await getSql()`
    SELECT id FROM progress_cases
    WHERE organization_id = ${orgId} AND patient_id = ${patientId} AND provider_id = ${providerId}
      AND lower(treatment) = lower(${treatment}) AND status = 'abierto' ORDER BY created_at LIMIT 1`) as unknown as Row[];
  return (rows[0]?.id as string | undefined) ?? null;
}

// ── Medidas (mm sobre la foto) ──

export interface PhotoMeasurement {
  id: string;
  photoId: string;
  kind: string;
  label: string;
  valueMm: number;
  createdAt: string;
}

const toMeasurement = (r: Row): PhotoMeasurement => ({
  id: r.id as string,
  photoId: r.photo_id as string,
  kind: r.kind as string,
  label: r.label as string,
  valueMm: Number(r.value_mm),
  createdAt: r.created_at as string,
});

export async function listMeasurements(patientId: string, orgId: string, providerId: string): Promise<PhotoMeasurement[]> {
  const rows = (await getSql()`
    SELECT m.id, m.photo_id, m.kind, m.label, m.value_mm, m.created_at
    FROM photo_measurements m JOIN progress_photos p ON p.id = m.photo_id
    WHERE p.patient_id = ${patientId} AND p.organization_id = ${orgId} AND p.provider_id = ${providerId}
      AND p.deleted_at IS NULL AND m.deleted_at IS NULL
    ORDER BY m.created_at LIMIT 1000`) as unknown as Row[];
  return rows.map(toMeasurement);
}

export async function addMeasurement(m: {
  organizationId: string;
  photoId: string;
  kind: string;
  label: string;
  valueMm: number;
  points: unknown;
  createdBy: string;
  createdAt: string;
}): Promise<PhotoMeasurement> {
  const rows = (await getSql()`
    INSERT INTO photo_measurements (id, organization_id, photo_id, kind, label, value_mm, points, created_by, created_at)
    VALUES (${`ms_${randomUUID().slice(0, 8)}`}, ${m.organizationId}, ${m.photoId}, ${m.kind}, ${m.label}, ${m.valueMm},
            ${JSON.stringify(m.points)}, ${m.createdBy}, ${m.createdAt})
    RETURNING id, photo_id, kind, label, value_mm, created_at`) as unknown as Row[];
  return toMeasurement(rows[0]);
}

/** A quién pertenece una medida (por su foto), para decidir permisos antes de borrarla. */
export async function getMeasurementOwner(id: string): Promise<PhotoOwner | null> {
  const rows = (await getSql()`
    SELECT p.id FROM photo_measurements m JOIN progress_photos p ON p.id = m.photo_id
    WHERE m.id = ${id} AND m.deleted_at IS NULL AND p.deleted_at IS NULL`) as unknown as Row[];
  return rows[0] ? getPhotoOwner(rows[0].id as string) : null;
}

export async function deleteMeasurement(id: string, at: string): Promise<void> {
  await getSql()`UPDATE photo_measurements SET deleted_at = ${at} WHERE id = ${id}`;
}

// ── Evaluación del médico ──

export interface PhotoAssessment {
  id: string;
  caseId: string;
  on: string;
  value: "peor" | "igual" | "mejor";
  note: string;
}

const toAssessment = (r: Row): PhotoAssessment => ({
  id: r.id as string,
  caseId: r.case_id as string,
  on: r.assessed_on as string,
  value: r.value as PhotoAssessment["value"],
  note: r.note as string,
});

export async function listAssessments(patientId: string, orgId: string, providerId: string): Promise<PhotoAssessment[]> {
  const rows = (await getSql()`
    SELECT a.id, a.case_id, a.assessed_on, a.value, a.note
    FROM photo_assessments a JOIN progress_cases c ON c.id = a.case_id
    WHERE c.patient_id = ${patientId} AND c.organization_id = ${orgId} AND c.provider_id = ${providerId}
    ORDER BY a.assessed_on LIMIT 1000`) as unknown as Row[];
  return rows.map(toAssessment);
}

export async function getCaseOwner(id: string): Promise<{ organizationId: string; patientId: string; providerId: string } | null> {
  const rows = (await getSql()`SELECT organization_id, patient_id, provider_id FROM progress_cases WHERE id = ${id}`) as unknown as Row[];
  const r = rows[0];
  return r ? { organizationId: r.organization_id as string, patientId: r.patient_id as string, providerId: r.provider_id as string } : null;
}

/** Una evaluación por seguimiento y fecha: si ya hay una ese día, se reemplaza. */
export async function upsertAssessment(a: { organizationId: string; caseId: string; on: string; value: string; note: string; createdBy: string; createdAt: string }): Promise<PhotoAssessment> {
  const rows = (await getSql()`
    INSERT INTO photo_assessments (id, organization_id, case_id, assessed_on, value, note, created_by, created_at)
    VALUES (${`as_${randomUUID().slice(0, 8)}`}, ${a.organizationId}, ${a.caseId}, ${a.on}, ${a.value}, ${a.note}, ${a.createdBy}, ${a.createdAt})
    ON CONFLICT (case_id, assessed_on) DO UPDATE SET value = EXCLUDED.value, note = EXCLUDED.note, created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at
    RETURNING id, case_id, assessed_on, value, note`) as unknown as Row[];
  return toAssessment(rows[0]);
}

export async function deleteAssessment(caseId: string, on: string): Promise<void> {
  await getSql()`DELETE FROM photo_assessments WHERE case_id = ${caseId} AND assessed_on = ${on}`;
}

// ── Compartir con el paciente ──

export interface PhotoShare {
  id: string;
  organizationId: string;
  patientId: string;
  providerId: string;
  caseId: string | null;
  photoIds: string[];
  expiresAt: string;
  createdAt: string;
  revokedAt: string | null;
  viewCount: number;
}

const toShare = (r: Row): PhotoShare => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  patientId: r.patient_id as string,
  providerId: r.provider_id as string,
  caseId: (r.case_id as string | null) ?? null,
  photoIds: JSON.parse(r.photo_ids as string) as string[],
  expiresAt: r.expires_at as string,
  createdAt: r.created_at as string,
  revokedAt: (r.revoked_at as string | null) ?? null,
  viewCount: Number(r.view_count),
});

/** Cuáles de estas fotos son subidas, no borradas y de este profesional / paciente / consultorio. */
export async function ownedUploadedPhotoIds(ids: string[], orgId: string, patientId: string, providerId: string): Promise<string[]> {
  if (!ids.length) return [];
  const rows = (await getSql()`
    SELECT id FROM progress_photos
    WHERE id IN ${getSql()(ids)} AND organization_id = ${orgId} AND patient_id = ${patientId} AND provider_id = ${providerId}
      AND deleted_at IS NULL AND uploaded_at IS NOT NULL`) as unknown as Row[];
  return rows.map((r) => r.id as string);
}

export async function createShare(c: {
  organizationId: string;
  patientId: string;
  providerId: string;
  caseId: string | null;
  photoIds: string[];
  expiresAt: string;
  createdBy: string;
  createdAt: string;
}): Promise<PhotoShare> {
  const rows = (await getSql()`
    INSERT INTO photo_shares (id, organization_id, patient_id, provider_id, case_id, photo_ids, expires_at, created_by, created_at)
    VALUES (${`sh_${randomUUID().slice(0, 10)}`}, ${c.organizationId}, ${c.patientId}, ${c.providerId}, ${c.caseId},
            ${JSON.stringify(c.photoIds)}, ${c.expiresAt}, ${c.createdBy}, ${c.createdAt})
    RETURNING *`) as unknown as Row[];
  return toShare(rows[0]);
}

export async function getShare(id: string): Promise<PhotoShare | null> {
  const rows = (await getSql()`SELECT * FROM photo_shares WHERE id = ${id}`) as unknown as Row[];
  return rows[0] ? toShare(rows[0]) : null;
}

/** Enlaces vigentes (no revocados ni vencidos) de este paciente que creó este profesional. */
export async function listActiveShares(patientId: string, orgId: string, providerId: string, nowIso: string): Promise<PhotoShare[]> {
  const rows = (await getSql()`
    SELECT * FROM photo_shares
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId}
      AND revoked_at IS NULL AND expires_at > ${nowIso}
    ORDER BY created_at DESC LIMIT 50`) as unknown as Row[];
  return rows.map(toShare);
}

export async function revokeShare(id: string, at: string): Promise<void> {
  await getSql()`UPDATE photo_shares SET revoked_at = ${at} WHERE id = ${id} AND revoked_at IS NULL`;
}

export async function countShareView(id: string, at: string): Promise<void> {
  await getSql()`UPDATE photo_shares SET view_count = view_count + 1, last_viewed_at = ${at} WHERE id = ${id}`;
}

/** Datos de las fotos elegidas (solo lo que se muestra en el enlace: nada de notas, medidas ni evaluación). */
export async function photosForShare(ids: string[]): Promise<{ id: string; treatment: string; area: string; stage: Stage; angle: Angle; takenOn: string }[]> {
  if (!ids.length) return [];
  const rows = (await getSql()`
    SELECT id, treatment, area, stage, angle, taken_on FROM progress_photos
    WHERE id IN ${getSql()(ids)} AND deleted_at IS NULL AND uploaded_at IS NOT NULL
    ORDER BY taken_on, created_at`) as unknown as Row[];
  return rows.map((r) => ({ id: r.id as string, treatment: r.treatment as string, area: r.area as string, stage: r.stage as Stage, angle: r.angle as Angle, takenOn: r.taken_on as string }));
}

/** ¿Esta consulta es de este paciente, de este profesional y de este consultorio? Para no atar una foto a una consulta ajena. */
export async function consultationBelongs(id: string, patientId: string, orgId: string, providerId: string): Promise<boolean> {
  const rows = (await getSql()`
    SELECT 1 FROM consultations
    WHERE id = ${id} AND patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId} LIMIT 1`) as unknown as Row[];
  return rows.length > 0;
}
