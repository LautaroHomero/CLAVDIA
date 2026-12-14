import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { createShare, ownedUploadedPhotoIds } from "@/lib/db/progress-repo";
import { patientInOrg } from "@/lib/db/repo";
import { realNowIso } from "@/lib/domain/clock";
import { ensureConsent } from "@/lib/domain/progress-upload";
import { parseShareRequest, shareExpiry } from "@/lib/domain/progress-share";
import { shareUrl } from "@/lib/share-url";

/**
 * Crea un enlace para que el paciente vea las fotos que el profesional eligió. Body: { photoIds, days (1|7|30), caseId?, consent }.
 * Pide el consentimiento `compartir_paciente` (se registra si el profesional lo confirma). No envía nada:
 * el profesional copia el enlace y se lo manda al paciente por el canal que prefiera.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const org = actor.activeOrg;
  if (actor.role !== "medico" || !org?.providerId) return Response.json({ error: "Solo para el/la profesional." }, { status: 403 });
  const { id } = await ctx.params;
  if (!(await patientInOrg(id, org.id))) return Response.json({ error: "Ese paciente no está en este consultorio." }, { status: 403 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const parsed = parseShareRequest(body);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });

  // Solo fotos propias, de este paciente y ya subidas: un id ajeno no se comparte.
  const owned = await ownedUploadedPhotoIds(parsed.value.photoIds, org.id, id, org.providerId);
  if (owned.length !== parsed.value.photoIds.length) return Response.json({ error: "Alguna de las fotos no se encontró." }, { status: 404 });

  const now = realNowIso();
  const who = { organizationId: org.id, patientId: id, providerId: org.providerId, userId: actor.userId, role: actor.role };
  const consent = await ensureConsent(who, parsed.value.consent, now, req, "compartir_paciente");
  if (!consent.ok) return Response.json({ error: consent.error, code: consent.code }, { status: consent.status });

  const share = await createShare({
    organizationId: org.id,
    patientId: id,
    providerId: org.providerId,
    caseId: parsed.value.caseId,
    photoIds: owned,
    expiresAt: shareExpiry(Date.now(), parsed.value.days),
    createdBy: actor.userId,
    createdAt: now,
  });
  await audit({ action: "patient.sharing", actor, resourceType: "progress_share", resourceId: share.id, patientId: id, detail: `enlace con ${owned.length} fotos, ${parsed.value.days} días`, req });
  return Response.json({ ok: true, share: { id: share.id, expiresAt: share.expiresAt, url: shareUrl(share, req) } });
}
