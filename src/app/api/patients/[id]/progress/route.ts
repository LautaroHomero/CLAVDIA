import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { hasPhotoConsent, listActiveShares, listAssessments, listMeasurements, listProgressPhotos } from "@/lib/db/progress-repo";
import { patientInOrg } from "@/lib/db/repo";
import { shareUrl } from "@/lib/share-url";
import { realNowIso } from "@/lib/domain/clock";
import { prepareUpload } from "@/lib/domain/progress-upload";

export const maxDuration = 30;

async function authorize(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return { error: Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 }) };
  const org = actor.activeOrg;
  if (actor.role !== "medico" || !org?.providerId) {
    return { error: Response.json({ error: "Las fotos de evolución son solo para el/la profesional." }, { status: 403 }) };
  }
  const { id } = await ctx.params;
  if (!(await patientInOrg(id, org.id))) {
    return { error: Response.json({ error: "Ese paciente no está en este consultorio." }, { status: 403 }) };
  }
  return { actor, org: { id: org.id, providerId: org.providerId }, patientId: id };
}

/** Fotos de evolución del paciente (solo metadatos; los píxeles van por /api/progress/[id]). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await authorize(req, ctx);
  if (a.error) return a.error;
  const now = realNowIso();
  const [photos, measurements, assessments, shares, hasConsent] = await Promise.all([
    listProgressPhotos(a.patientId, a.org.id, a.org.providerId),
    listMeasurements(a.patientId, a.org.id, a.org.providerId),
    listAssessments(a.patientId, a.org.id, a.org.providerId),
    listActiveShares(a.patientId, a.org.id, a.org.providerId, now),
    hasPhotoConsent(a.patientId, a.org.id),
  ]);
  await audit({ action: "patient.read", actor: a.actor, resourceType: "progress", resourceId: a.patientId, patientId: a.patientId, req });
  return Response.json({ ok: true, photos, hasConsent,
    measurements,
    assessments,
    shares: shares.map((x) => ({ id: x.id, caseId: x.caseId, photoIds: x.photoIds, expiresAt: x.expiresAt, createdAt: x.createdAt, viewCount: x.viewCount, url: shareUrl(x, req) })),
  });
}

/**
 * Prepara la carga de una foto. JSON con los metadatos (tratamiento, zona, ángulo, momento, fechas, nota,
 * visibleToPatient, consent). Crea la foto "pendiente" y devuelve URLs firmadas para que el navegador suba
 * `full` y `thumb` (JPEG ya reducidos, sin EXIF) directo al bucket; después se confirma en
 * `POST /api/progress/[id]/confirm`.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await authorize(req, ctx);
  if (a.error) return a.error;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const r = await prepareUpload(
    { organizationId: a.org.id, patientId: a.patientId, providerId: a.org.providerId, userId: a.actor.userId, role: a.actor.role },
    body,
    req,
  );
  if (!r.ok) return Response.json({ error: r.error, code: r.code }, { status: r.status });
  return Response.json({ ok: true, photo: r.photo, uploads: r.uploads });
}
