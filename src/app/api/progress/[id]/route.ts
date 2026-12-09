import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { deleteProgressPhoto, getPhotoBytes, getPhotoOwner, updateProgressPhoto } from "@/lib/db/progress-repo";
import { realNowIso } from "@/lib/domain/clock";
import { canManagePhoto, canViewPhoto, parsePatch } from "@/lib/domain/progress";

type Ctx = { params: Promise<{ id: string }> };

/** La imagen. `?size=thumb` trae la miniatura. Privada: nunca se cachea fuera del navegador del usuario. */
export async function GET(req: Request, ctx: Ctx) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "No autenticado." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getPhotoOwner(id);
  // 404 también cuando no tiene permiso: no se revela qué fotos existen.
  if (!owner || !canViewPhoto(actor, owner)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  const size = new URL(req.url).searchParams.get("size") === "thumb" ? "thumb" : "full";
  const img = await getPhotoBytes(id, size);
  if (!img) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  if (size === "full") {
    await audit({ action: "patient.read", actor, organizationId: owner.organizationId, resourceType: "progress", resourceId: id, patientId: owner.patientId, req });
  }
  return new Response(new Uint8Array(img.bytes), {
    headers: { "content-type": img.mime, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
  });
}

/** Edita metadatos: tratamiento, zona, ángulo, momento, fechas, nota y si el paciente la ve. */
export async function PATCH(req: Request, ctx: Ctx) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "No autenticado." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getPhotoOwner(id);
  if (!owner || !canManagePhoto(actor, owner)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const patch = parsePatch(body, realNowIso().slice(0, 10));
  if (!patch.ok) return Response.json({ error: patch.error }, { status: patch.status });
  await updateProgressPhoto(id, patch.value);
  await audit({ action: "patient.update", actor, resourceType: "progress", resourceId: id, patientId: owner.patientId, detail: "foto de evolución", req });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "No autenticado." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getPhotoOwner(id);
  if (!owner || !canManagePhoto(actor, owner)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  await deleteProgressPhoto(id, realNowIso());
  await audit({ action: "patient.update", actor, resourceType: "progress", resourceId: id, patientId: owner.patientId, detail: "foto de evolución borrada", req });
  return Response.json({ ok: true });
}
