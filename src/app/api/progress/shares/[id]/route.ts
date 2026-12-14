import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { getShare, revokeShare } from "@/lib/db/progress-repo";
import { realNowIso } from "@/lib/domain/clock";
import { canManagePhoto } from "@/lib/domain/progress";

/** Revoca el enlace: deja de abrir en el acto, aunque el token siga vigente. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id } = await ctx.params;
  const share = await getShare(id);
  if (!share || !canManagePhoto(actor, share)) return Response.json({ error: "Enlace no encontrado." }, { status: 404 });
  await revokeShare(id, realNowIso());
  await audit({ action: "patient.sharing", actor, resourceType: "progress_share", resourceId: id, patientId: share.patientId, detail: "enlace revocado", req });
  return Response.json({ ok: true });
}
