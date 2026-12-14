import { actorFromRequest } from "@/lib/auth/actor";
import { getPhotoOwner } from "@/lib/db/progress-repo";
import { canManagePhoto } from "@/lib/domain/progress";
import { confirmUpload } from "@/lib/domain/progress-upload";

export const maxDuration = 30;

/** Confirma la subida directa al bucket: verifica que `full` y `thumb` sean JPEG del tamaño permitido y guarda la huella. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getPhotoOwner(id);
  if (!owner || !canManagePhoto(actor, owner)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  const r = await confirmUpload(
    { organizationId: owner.organizationId, patientId: owner.patientId, providerId: owner.providerId, userId: actor.userId, role: actor.role },
    id,
    req,
  );
  return r.ok ? Response.json({ ok: true }) : Response.json({ error: r.error }, { status: r.status });
}
