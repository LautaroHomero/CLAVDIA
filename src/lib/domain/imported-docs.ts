import { createHash } from "node:crypto";
import { audit } from "@/lib/audit";
import {
  addPendingDoc,
  DOC_REMOVE_DAYS,
  confirmDocUpload,
  deleteImportedDoc,
  findDuplicateDoc,
  getDocOwner,
  type DocOwner,
  type ImportedDoc,
} from "@/lib/db/imported-docs-repo";
import { createSignedReadUrl, createSignedUploadUrl, downloadObject, removeObjects, storageConfigured } from "@/lib/storage/progress-storage";
import { realNowIso } from "./clock";

/*
 * Historias clínicas importadas (PDF) desde la ficha de UN paciente. Subida en dos pasos, igual que las fotos:
 * preparar → el navegador sube directo al bucket → confirmar (acá se verifica que sea un PDF, su tamaño y su huella).
 * La autorización (médico del consultorio, paciente del consultorio) se resuelve en cada endpoint; acá llega como `who`.
 */

export const MAX_DOC_BYTES = 50 * 1024 * 1024;

export interface DocUploader {
  organizationId: string;
  patientId: string;
  providerId: string;
  userId: string;
}

export type DocErrorCode = "formato" | "tamano" | "protegido" | "ilegible" | "duplicado" | "no_llego" | "almacenamiento";
export type DocFail = { ok: false; error: string; status: number; code?: DocErrorCode; existing?: { filename: string; createdAt: string } };

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");

export async function prepareDoc(
  who: DocUploader,
  body: Record<string, unknown>,
): Promise<{ ok: true; doc: ImportedDoc; upload: string } | DocFail> {
  if (!storageConfigured()) {
    return { ok: false, error: "El almacenamiento de archivos no está configurado en este entorno.", status: 503, code: "almacenamiento" };
  }
  const filename = clean(body.filename, 200);
  const size = Number(body.size);
  if (!/\.pdf$/i.test(filename)) {
    return { ok: false, error: "Solo se pueden importar historias en PDF. Si lo tenés en Word, guardalo como PDF.", status: 400, code: "formato" };
  }
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: "Pedido inválido.", status: 400 };
  if (size > MAX_DOC_BYTES) {
    return { ok: false, error: "El archivo pesa más de 50 MB. Comprimilo o subilo en dos partes.", status: 413, code: "tamano" };
  }
  const now = realNowIso();
  const { doc, path } = await addPendingDoc({
    organizationId: who.organizationId,
    patientId: who.patientId,
    providerId: who.providerId,
    filename,
    sizeBytes: Math.round(size),
    period: clean(body.period, 80),
    source: clean(body.source, 120),
    createdBy: who.userId,
    createdAt: now,
  });
  try {
    return { ok: true, doc, upload: await createSignedUploadUrl(path) };
  } catch {
    await deleteImportedDoc(doc.id, now);
    return { ok: false, error: "No se pudo preparar la subida. Probá de nuevo.", status: 502, code: "almacenamiento" };
  }
}

/** ¿Es un PDF? (la firma `%PDF-` va al principio, tolerando algo de basura antes). */
export function looksLikePdf(buf: Buffer): boolean {
  return buf.subarray(0, 1024).includes("%PDF-");
}

/** Un PDF con contraseña declara un diccionario /Encrypt en su trailer. */
export function isEncryptedPdf(buf: Buffer): boolean {
  return buf.includes("/Encrypt");
}

/** Verifica lo que el navegador subió. Con `force` se acepta un archivo que ya estaba cargado. */
export async function confirmDoc(who: DocUploader, docId: string, force: boolean, req?: Request): Promise<{ ok: true } | DocFail> {
  const owner = await getDocOwner(docId);
  if (!owner || !sameOwner(owner, who)) return { ok: false, error: "Documento no encontrado.", status: 404 };
  if (owner.uploaded) return { ok: true };
  const bytes = await downloadObject(owner.storagePath);
  if (!bytes) return { ok: false, error: "El archivo no llegó al almacenamiento. Probá de nuevo.", status: 409, code: "no_llego" };

  const reject = async (f: DocFail): Promise<DocFail> => {
    await removeObjects([owner.storagePath]);
    await deleteImportedDoc(docId, realNowIso());
    return f;
  };
  if (bytes.length > MAX_DOC_BYTES) return reject({ ok: false, error: "El archivo pesa más de 50 MB.", status: 413, code: "tamano" });
  if (!looksLikePdf(bytes)) {
    return reject({ ok: false, error: "No pudimos abrir el archivo: está dañado o no es un PDF.", status: 422, code: "ilegible" });
  }
  if (isEncryptedPdf(bytes)) {
    return reject({
      ok: false,
      error: "Este PDF está protegido con contraseña. Guardalo sin contraseña y volvé a subirlo.",
      status: 422,
      code: "protegido",
    });
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (!force) {
    const dup = await findDuplicateDoc(who.patientId, who.organizationId, who.providerId, sha256, docId);
    if (dup) {
      // El archivo queda subido (pendiente) por si decide importarlo igual: se confirma con force.
      return { ok: false, error: "Este archivo ya está en la ficha.", status: 409, code: "duplicado", existing: { filename: dup.filename, createdAt: dup.createdAt } };
    }
  }
  const now = realNowIso();
  await confirmDocUpload(docId, sha256, bytes.length, now);
  await audit({
    action: "patient.update",
    userId: who.userId,
    organizationId: who.organizationId,
    resourceType: "imported_document",
    resourceId: docId,
    patientId: who.patientId,
    detail: "historia clínica importada (PDF)",
    req,
  });
  return { ok: true };
}

const sameOwner = (o: DocOwner, who: DocUploader) =>
  o.organizationId === who.organizationId && o.providerId === who.providerId && o.patientId === who.patientId;

/** URL firmada de lectura (60 s) para abrir el PDF. */
export async function openDoc(who: DocUploader, docId: string, req?: Request): Promise<{ ok: true; url: string; filename: string } | DocFail> {
  const owner = await getDocOwner(docId);
  if (!owner || !owner.uploaded || !sameOwner(owner, who)) return { ok: false, error: "Documento no encontrado.", status: 404 };
  const url = await createSignedReadUrl(owner.storagePath);
  if (!url) return { ok: false, error: "No se pudo abrir el archivo.", status: 502, code: "almacenamiento" };
  await audit({
    action: "patient.read",
    userId: who.userId,
    organizationId: who.organizationId,
    resourceType: "imported_document",
    resourceId: docId,
    patientId: who.patientId,
    req,
  });
  return { ok: true, url, filename: owner.filename };
}

/** Quita el documento: libre mientras está pendiente o durante los primeros días; después ya es parte de la historia. */
export async function removeDoc(who: DocUploader, docId: string, req?: Request): Promise<{ ok: true } | DocFail> {
  const owner = await getDocOwner(docId);
  if (!owner || !sameOwner(owner, who)) return { ok: false, error: "Documento no encontrado.", status: 404 };
  const now = realNowIso();
  if (owner.uploaded && new Date(owner.createdAt).getTime() + DOC_REMOVE_DAYS * 86_400_000 < new Date(now).getTime()) {
    return { ok: false, error: `Pasaron más de ${DOC_REMOVE_DAYS} días: este documento ya es parte de la historia clínica y no se puede quitar.`, status: 409 };
  }
  await deleteImportedDoc(docId, now);
  await removeObjects([owner.storagePath]);
  await audit({
    action: "patient.update",
    userId: who.userId,
    organizationId: who.organizationId,
    resourceType: "imported_document",
    resourceId: docId,
    patientId: who.patientId,
    detail: "historia clínica importada quitada",
    req,
  });
  return { ok: true };
}
