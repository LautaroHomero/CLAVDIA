import { audit } from "@/lib/audit";
import {
  MAX_PHOTO_BYTES,
  MAX_THUMB_BYTES,
  addPendingPhoto,
  consultationBelongs,
  confirmPhotoUpload,
  findOrCreateCase,
  getPhotoOwner,
  hasPhotoConsent,
  openConsultationId,
  recordPhotoConsent,
  type ConsentScope,
  type ProgressPhoto,
} from "@/lib/db/progress-repo";
import { createSignedUploadUrl, downloadObject, storageConfigured } from "@/lib/storage/progress-storage";
import { realNowIso } from "./clock";
import { consentDecision, parseUploadMeta, verifyUploadedJpeg } from "./progress";

/*
 * Carga de una foto de evolución, en dos pasos (preparar → subir directo al bucket → confirmar). La usan
 * tanto el endpoint con sesión del médico como el del celular con token del QR: la autorización se resuelve
 * en cada caller y acá llega ya como `who`.
 */

export interface Uploader {
  organizationId: string;
  patientId: string;
  providerId: string;
  userId: string;
  role?: string;
}

type Fail = { ok: false; error: string; status: number; code?: string };

export async function prepareUpload(
  who: Uploader,
  body: Record<string, unknown>,
  req?: Request,
): Promise<{ ok: true; photo: ProgressPhoto; uploads: { full: string; thumb: string } } | Fail> {
  if (!storageConfigured()) return { ok: false, error: "El almacenamiento de fotos no está configurado en este entorno.", status: 503 };
  const now = realNowIso();
  const parsed = parseUploadMeta(body, now.slice(0, 10));
  if (!parsed.ok) return parsed;
  const m = parsed.value;

  const consent = await ensureConsent(who, m.consent, now, req);
  if (!consent.ok) return consent;

  const consultationId = await resolveConsultation(who, m.consultationId);
  if (consultationId === false) return { ok: false, error: "Esa consulta no es de este paciente.", status: 400 };
  const caseId = await findOrCreateCase({
    organizationId: who.organizationId,
    patientId: who.patientId,
    providerId: who.providerId,
    treatment: m.treatment,
    area: m.area,
    startedOn: m.takenOn,
    createdAt: now,
  });
  const { photo, paths } = await addPendingPhoto({
    ...m,
    consultationId,
    caseId,
    organizationId: who.organizationId,
    patientId: who.patientId,
    providerId: who.providerId,
    createdBy: who.userId,
    createdAt: now,
  });
  try {
    const [full, thumb] = await Promise.all([createSignedUploadUrl(paths.full), createSignedUploadUrl(paths.thumb)]);
    await log(who, photo.id, "foto de evolución (subida preparada)", req);
    return { ok: true, photo, uploads: { full, thumb } };
  } catch {
    return { ok: false, error: "No se pudo preparar la subida. Probá de nuevo.", status: 502 };
  }
}

/**
 * La consulta a la que se ata la foto: la que pidió el cliente (si es de este paciente y de este profesional), o la
 * abierta del paciente. `false` si pidió una que no corresponde.
 */
export async function resolveConsultation(who: Uploader, requested: string | null): Promise<string | null | false> {
  if (requested) return (await consultationBelongs(requested, who.patientId, who.organizationId, who.providerId)) ? requested : false;
  return openConsultationId(who.patientId, who.organizationId, who.providerId);
}

/** Sin consentimiento clínico registrado no se carga la primera foto; si el profesional lo confirma ahora, se registra. */
export async function ensureConsent(
  who: Uploader,
  givenNow: boolean,
  now: string,
  req?: Request,
  scope: ConsentScope = "clinico",
): Promise<{ ok: true } | Fail> {
  const decision = consentDecision(await hasPhotoConsent(who.patientId, who.organizationId, scope), givenNow);
  if (decision === "required") {
    return { ok: false, error: scope === "clinico" ? "Falta el consentimiento del paciente para sacarle fotos." : "Falta el consentimiento del paciente para compartirle las fotos.", status: 409, code: "consent_required" };
  }
  if (decision === "record") {
    await recordPhotoConsent({ patientId: who.patientId, organizationId: who.organizationId, scope, recordedBy: who.userId, at: now });
    await audit({
      action: "patient.update",
      userId: who.userId,
      organizationId: who.organizationId,
      resourceType: "photo_consent",
      resourceId: who.patientId,
      patientId: who.patientId,
      detail: `consentimiento de fotos (${scope})`,
      req,
    });
  }
  return { ok: true };
}

/** Verifica lo que el navegador subió al bucket y deja la foto visible. */
export async function confirmUpload(who: Uploader, photoId: string, req?: Request): Promise<{ ok: true } | Fail> {
  const owner = await getPhotoOwner(photoId);
  const notFound: Fail = { ok: false, error: "Foto no encontrada.", status: 404 };
  if (
    !owner || !owner.storagePath || !owner.thumbPath ||
    owner.organizationId !== who.organizationId || owner.providerId !== who.providerId || owner.patientId !== who.patientId
  ) {
    return notFound;
  }
  if (owner.uploaded) return { ok: true };
  const [full, thumb] = await Promise.all([downloadObject(owner.storagePath), downloadObject(owner.thumbPath)]);
  if (!full || !thumb) return { ok: false, error: "La imagen no llegó al almacenamiento. Probá de nuevo.", status: 409 };
  const f = verifyUploadedJpeg(full, MAX_PHOTO_BYTES);
  if (!f.ok) return f;
  const t = verifyUploadedJpeg(thumb, MAX_THUMB_BYTES);
  if (!t.ok) return t;
  await confirmPhotoUpload(photoId, f.value.sha256, realNowIso());
  await log(who, photoId, "foto de evolución", req);
  return { ok: true };
}

const log = (who: Uploader, id: string, detail: string, req?: Request) =>
  audit({ action: "patient.update", userId: who.userId, organizationId: who.organizationId, resourceType: "progress", resourceId: id, patientId: who.patientId, detail, req });
