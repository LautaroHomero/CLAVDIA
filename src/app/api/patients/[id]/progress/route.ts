import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { addProgressPhoto, listProgressPhotos } from "@/lib/db/progress-repo";
import { patientInOrg } from "@/lib/db/repo";
import { realNowIso } from "@/lib/domain/clock";
import { parseUpload } from "@/lib/domain/progress";

export const maxDuration = 30;

async function authorize(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return { error: Response.json({ error: "No autenticado." }, { status: 401 }) };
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
  const photos = await listProgressPhotos(a.patientId, a.org.id, a.org.providerId);
  await audit({ action: "patient.read", actor: a.actor, resourceType: "progress", resourceId: a.patientId, patientId: a.patientId, req });
  return Response.json({ ok: true, photos });
}

/**
 * Carga una foto. multipart/form-data con `image` y `thumb` (JPEG ya reducidos en el navegador) más
 * treatment, area, angle, stage, takenOn, sessionOn, note, visibleToPatient, width, height.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await authorize(req, ctx);
  if (a.error) return a.error;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Formulario inválido." }, { status: 400 });
  }
  const now = realNowIso();
  const parsed = await parseUpload(form, now.slice(0, 10));
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
  const photo = await addProgressPhoto({
    ...parsed.value,
    organizationId: a.org.id,
    patientId: a.patientId,
    providerId: a.org.providerId,
    createdBy: a.actor.userId,
    createdAt: now,
  });
  await audit({ action: "patient.update", actor: a.actor, resourceType: "progress", resourceId: photo.id, patientId: a.patientId, detail: "foto de evolución", req });
  return Response.json({ ok: true, photo });
}
