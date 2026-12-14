import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { deleteProgressPhoto, findOrCreateCase, getPhotoFile, getPhotoOwner, updateProgressPhoto } from "@/lib/db/progress-repo";
import { createSignedReadUrl } from "@/lib/storage/progress-storage";
import { realNowIso } from "@/lib/domain/clock";
import { canManagePhoto, canViewPhoto, parsePatch } from "@/lib/domain/progress";

type Ctx = { params: Promise<{ id: string }> };

/**
 * La imagen. `?size=thumb` trae la miniatura. Valida rol y organización y responde con una redirección a una
 * URL firmada de ~60 s (fotos en el bucket) o con los bytes (fotos que todavía están en la base). Nunca hay
 * una URL pública ni cacheable.
 */
export async function GET(req: Request, ctx: Ctx) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getPhotoOwner(id);
  // 404 también cuando no tiene permiso: no se revela qué fotos existen.
  if (!owner || !owner.uploaded || !canViewPhoto(actor, owner)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  const size = new URL(req.url).searchParams.get("size") === "thumb" ? "thumb" : "full";
  const file = await getPhotoFile(id, size);
  if (!file) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  if (size === "full") {
    await audit({ action: "patient.read", actor, organizationId: owner.organizationId, resourceType: "progress", resourceId: id, patientId: owner.patientId, req });
  }
  const noStore = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
  if (file.path) {
    const url = await createSignedReadUrl(file.path);
    if (!url) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
    return new Response(null, { status: 302, headers: { location: url, ...noStore } });
  }
  return new Response(new Uint8Array(file.bytes!), { headers: { "content-type": file.mime, ...noStore } });
}

/** Edita metadatos: tratamiento, zona, ángulo, momento, fechas, nota y si el paciente la ve. */
export async function PATCH(req: Request, ctx: Ctx) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getPhotoOwner(id);
  if (!owner || !canManagePhoto(actor, owner)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const patch = parsePatch(body, realNowIso().slice(0, 10));
  if (!patch.ok) return Response.json({ error: patch.error }, { status: patch.status });
  // Cambiar el tratamiento mueve la foto al seguimiento de ese tratamiento.
  if (patch.value.treatment && patch.value.treatment.toLowerCase() !== owner.treatment.toLowerCase()) {
    const now = realNowIso();
    patch.value.caseId = await findOrCreateCase({
      organizationId: owner.organizationId,
      patientId: owner.patientId,
      providerId: owner.providerId,
      treatment: patch.value.treatment,
      area: patch.value.area ?? "",
      startedOn: patch.value.takenOn ?? now.slice(0, 10),
      createdAt: now,
    });
  }
  await updateProgressPhoto(id, patch.value);
  await audit({ action: "patient.update", actor, resourceType: "progress", resourceId: id, patientId: owner.patientId, detail: "foto de evolución", req });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id } = await ctx.params;
  const owner = await getPhotoOwner(id);
  if (!owner || !canManagePhoto(actor, owner)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  await deleteProgressPhoto(id, realNowIso());
  await audit({ action: "patient.update", actor, resourceType: "progress", resourceId: id, patientId: owner.patientId, detail: "foto de evolución borrada", req });
  return Response.json({ ok: true });
}
