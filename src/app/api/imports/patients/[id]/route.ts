import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { undoPatientImport } from "@/lib/db/import-repo";

/** Deshace una importación del consultorio activo (DELETE). Solo administración. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor || actor.role === "paciente" || !actor.activeOrg) {
    return Response.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }
  if (!actor.activeOrg.canAdmin) {
    return Response.json({ ok: false, error: "Solo la administración del consultorio puede deshacer una importación." }, { status: 403 });
  }
  const { id } = await ctx.params;
  const res = await undoPatientImport(actor.activeOrg.id, id);
  if (!res) return Response.json({ ok: false, error: "No encontré esa importación (o ya estaba deshecha)." }, { status: 404 });
  if (res === "expired") {
    return Response.json({ ok: false, error: "Pasaron más de 7 días: esta importación ya no se puede deshacer." }, { status: 409 });
  }
  await audit({
    action: "import.undo",
    actor,
    resourceType: "import_batch",
    resourceId: id,
    detail: `quitados=${res.removed} conActividad=${res.kept}`,
    req,
  });
  return Response.json({ ok: true, ...res });
}
