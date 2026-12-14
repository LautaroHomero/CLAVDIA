import { randomUUID } from "node:crypto";
import { realNowIso } from "@/lib/domain/clock";
import { getSql } from "./connection";

/** Un documento importado se puede quitar durante estos días; después queda como parte de la historia. */
export const DOC_REMOVE_DAYS = 7;
const removableUntil = (createdAt: string) => new Date(createdAt).getTime() + DOC_REMOVE_DAYS * 86_400_000;

type Row = Record<string, unknown>;

export interface ImportedDoc {
  id: string;
  filename: string;
  sizeBytes: number;
  period: string;
  source: string;
  createdAt: string;
  uploadedAt: string | null;
  /** ¿Todavía se puede quitar? */
  removable: boolean;
}

const COLS = "id, filename, size_bytes, period, source, created_at, uploaded_at";
const toDoc = (r: Row): ImportedDoc => ({
  id: r.id as string,
  filename: r.filename as string,
  sizeBytes: Number(r.size_bytes),
  period: r.period as string,
  source: r.source as string,
  createdAt: r.created_at as string,
  uploadedAt: (r.uploaded_at as string) ?? null,
  removable: removableUntil(r.created_at as string) > new Date(realNowIso()).getTime(),
});

/** Ruta en el bucket: `{org}/{paciente}/{doc}.pdf`. */
export const docPath = (orgId: string, patientId: string, docId: string) => `${orgId}/${patientId}/${docId}.pdf`;

export interface NewImportedDoc {
  organizationId: string;
  patientId: string;
  providerId: string;
  filename: string;
  sizeBytes: number;
  period: string;
  source: string;
  createdBy: string;
  createdAt: string;
}

/** Crea el documento "pendiente": no se ve hasta que se verifica la subida. */
export async function addPendingDoc(d: NewImportedDoc): Promise<{ doc: ImportedDoc; path: string }> {
  const id = `doc_${randomUUID().slice(0, 8)}`;
  const path = docPath(d.organizationId, d.patientId, id);
  const rows = (await getSql()`
    INSERT INTO imported_documents (id, organization_id, patient_id, provider_id, filename, size_bytes, period, source, storage_path, created_by, created_at)
    VALUES (${id}, ${d.organizationId}, ${d.patientId}, ${d.providerId}, ${d.filename}, ${d.sizeBytes}, ${d.period}, ${d.source}, ${path}, ${d.createdBy}, ${d.createdAt})
    RETURNING ${getSql().unsafe(COLS)}`) as unknown as Row[];
  return { doc: toDoc(rows[0]), path };
}

export interface DocOwner {
  id: string;
  organizationId: string;
  patientId: string;
  providerId: string;
  storagePath: string;
  uploaded: boolean;
  createdAt: string;
  filename: string;
}

export async function getDocOwner(id: string): Promise<DocOwner | null> {
  const [r] = (await getSql()`
    SELECT id, organization_id, patient_id, provider_id, storage_path, uploaded_at, created_at, filename
    FROM imported_documents WHERE id = ${id} AND deleted_at IS NULL`) as unknown as Row[];
  if (!r) return null;
  return {
    id: r.id as string,
    organizationId: r.organization_id as string,
    patientId: r.patient_id as string,
    providerId: r.provider_id as string,
    storagePath: r.storage_path as string,
    uploaded: r.uploaded_at != null,
    createdAt: r.created_at as string,
    filename: r.filename as string,
  };
}

export async function listImportedDocs(patientId: string, orgId: string, providerId: string): Promise<ImportedDoc[]> {
  const rows = (await getSql()`
    SELECT ${getSql().unsafe(COLS)} FROM imported_documents
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId}
      AND uploaded_at IS NOT NULL AND deleted_at IS NULL
    ORDER BY created_at DESC`) as unknown as Row[];
  return rows.map(toDoc);
}

/** ¿Ya hay un archivo idéntico (misma huella) cargado a este paciente por este profesional? */
export async function findDuplicateDoc(patientId: string, orgId: string, providerId: string, sha256: string, exceptId: string): Promise<ImportedDoc | null> {
  const [r] = (await getSql()`
    SELECT ${getSql().unsafe(COLS)} FROM imported_documents
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId}
      AND sha256 = ${sha256} AND uploaded_at IS NOT NULL AND deleted_at IS NULL AND id <> ${exceptId}
    LIMIT 1`) as unknown as Row[];
  return r ? toDoc(r) : null;
}

export async function confirmDocUpload(id: string, sha256: string, sizeBytes: number, at: string): Promise<void> {
  await getSql()`UPDATE imported_documents SET sha256 = ${sha256}, size_bytes = ${sizeBytes}, uploaded_at = ${at} WHERE id = ${id} AND deleted_at IS NULL`;
}

export async function deleteImportedDoc(id: string, at: string): Promise<void> {
  await getSql()`UPDATE imported_documents SET deleted_at = ${at} WHERE id = ${id}`;
}
