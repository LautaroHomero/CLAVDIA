import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { deleteMeasurement, getMeasurementOwner } from "@/lib/db/progress-repo";
import { realNowIso } from "@/lib/domain/clock";
import { canManagePhoto } from "@/lib/domain/progress";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getMeasurementOwner(id);
  if (!owner || !canManagePhoto(actor, owner)) return Response.json({ error: "Medida no encontrada." }, { status: 404 });
  await deleteMeasurement(id, realNowIso());
  await audit({ action: "patient.update", actor, resourceType: "progress", resourceId: owner.id, patientId: owner.patientId, detail: "medida borrada", req });
  return Response.json({ ok: true });
}
