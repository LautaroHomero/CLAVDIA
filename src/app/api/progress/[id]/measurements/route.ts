import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { addMeasurement, getPhotoOwner } from "@/lib/db/progress-repo";
import { realNowIso } from "@/lib/domain/clock";
import { parseMeasurement } from "@/lib/domain/measure";
import { canManagePhoto } from "@/lib/domain/progress";

/**
 * Guarda una medida en mm sobre la foto. Body: { label?, kind?, points: { ref: {a,b}, target: {a,b}, refMm } } con
 * puntos relativos (0..1). Los mm los calcula el servidor. Solo el profesional dueño de la foto.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getPhotoOwner(id);
  if (!owner || !owner.uploaded || !canManagePhoto(actor, owner)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const m = parseMeasurement(body, owner.width, owner.height);
  if (!m.ok) return Response.json({ error: m.error }, { status: m.status });
  const measurement = await addMeasurement({
    organizationId: owner.organizationId,
    photoId: id,
    kind: m.value.kind,
    label: m.value.label,
    valueMm: m.value.valueMm,
    points: m.value.points,
    createdBy: actor.userId,
    createdAt: realNowIso(),
  });
  await audit({ action: "patient.update", actor, resourceType: "progress", resourceId: id, patientId: owner.patientId, detail: "medida en foto de evolución", req });
  return Response.json({ ok: true, measurement });
}
