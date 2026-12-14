import { audit } from "@/lib/audit";
import { listImportedDocs } from "@/lib/db/imported-docs-repo";
import { prepareDoc } from "@/lib/domain/imported-docs";
import { authorizeDocs } from "./_auth";

/**
 * Historias clínicas importadas (PDF) de un paciente. Es dato clínico: solo el/la profesional, solo en su
 * consultorio y solo lo que cargó él/ella.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await authorizeDocs(req, ctx);
  if (a.error) return a.error;
  const docs = await listImportedDocs(a.who.patientId, a.who.organizationId, a.who.providerId);
  await audit({ action: "patient.read", actor: a.actor, resourceType: "imported_documents", resourceId: a.who.patientId, patientId: a.who.patientId, req });
  return Response.json({ ok: true, docs });
}

/** Paso 1: registra el documento y devuelve la URL firmada para subir el PDF directo al bucket. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await authorizeDocs(req, ctx);
  if (a.error) return a.error;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const r = await prepareDoc(a.who, body);
  if (!r.ok) return Response.json({ error: r.error, code: r.code }, { status: r.status });
  return Response.json({ ok: true, doc: r.doc, upload: r.upload });
}
