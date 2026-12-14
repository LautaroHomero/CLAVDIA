import { actorFromRequest } from "@/lib/auth/actor";
import { signLink, linkUrl } from "@/lib/auth/action-link";
import { findOpenCase, latestReferencePhoto } from "@/lib/db/progress-repo";
import { patientInOrg } from "@/lib/db/repo";
import { realNowIso } from "@/lib/domain/clock";
import { parseUploadMeta } from "@/lib/domain/progress";
import { ensureConsent, resolveConsultation } from "@/lib/domain/progress-upload";

/** Cuánto vive el QR: lo justo para una sesión de fotos. */
const TTL_MS = 20 * 60_000;

/**
 * Genera el enlace (para el QR) con el que el celular del profesional saca fotos de este paciente y las deja
 * en su seguimiento y en la consulta abierta. Mismos metadatos que una carga; el consentimiento se registra acá.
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
  const now = realNowIso();
  const parsed = parseUploadMeta(body, now.slice(0, 10));
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: parsed.status });
  const m = parsed.value;

  const who = { organizationId: org.id, patientId: id, providerId: org.providerId, userId: actor.userId, role: actor.role };
  const consent = await ensureConsent(who, m.consent, now, req);
  if (!consent.ok) return Response.json({ error: consent.error, code: consent.code }, { status: consent.status });

  const consultationId = await resolveConsultation(who, m.consultationId);
  if (consultationId === false) return Response.json({ error: "Esa consulta no es de este paciente." }, { status: 400 });
  const caseId = await findOpenCase(org.id, id, org.providerId, m.treatment);
  const ref = caseId ? await latestReferencePhoto(caseId, m.angle) : null;
  const exp = Date.now() + TTL_MS;
  const token = signLink({
    k: "foto",
    o: org.id,
    p: id,
    v: org.providerId,
    u: actor.userId,
    t: m.treatment,
    ar: m.area,
    an: m.angle,
    s: m.stage,
    d: m.takenOn,
    vis: m.visibleToPatient,
    c: consultationId ?? undefined,
    r: ref ?? undefined,
    exp,
  });
  // Sin APP_URL, el origen desde el que el médico abrió la app (en desarrollo, un localhost que el celular no ve).
  const url = process.env.APP_URL ? linkUrl(token) : `${new URL(req.url).origin}/t/${token}`;
  return Response.json({ ok: true, url, expiresAt: new Date(exp).toISOString() });
}
