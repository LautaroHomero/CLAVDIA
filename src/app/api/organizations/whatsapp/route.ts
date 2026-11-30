import { actorFromRequest } from "@/lib/auth/actor";
import { getOrganization, setOrgWhatsApp } from "@/lib/db/repo";
import { toE164, whatsappCredentialsSet } from "@/lib/notify";

/**
 * Número de WhatsApp propio del consultorio activo (remitente de los avisos a
 * sus pacientes). Solo para quien administra el consultorio.
 */
async function adminOrgId(req: Request): Promise<string | Response> {
  const actor = await actorFromRequest(req);
  if (!actor || actor.role === "paciente" || !actor.activeOrg) {
    return Response.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }
  if (!actor.activeOrg.canAdmin) {
    return Response.json({ ok: false, error: "Solo un administrador puede configurar WhatsApp." }, { status: 403 });
  }
  return actor.activeOrg.id;
}

export async function GET(req: Request) {
  const orgId = await adminOrgId(req);
  if (typeof orgId !== "string") return orgId;
  const org = await getOrganization(orgId);
  return Response.json({
    ok: true,
    whatsappFrom: org?.whatsappFrom ?? "",
    providerReady: whatsappCredentialsSet(),
  });
}

/** Body `{ whatsappFrom: string }`; vacío desactiva WhatsApp para este consultorio. */
export async function PATCH(req: Request) {
  const orgId = await adminOrgId(req);
  if (typeof orgId !== "string") return orgId;

  const body = (await req.json().catch(() => ({}))) as { whatsappFrom?: string };
  const raw = body.whatsappFrom?.trim() ?? "";
  const e164 = raw ? toE164(raw) : "";
  if (raw && !e164) {
    return Response.json({ ok: false, error: "El número no parece válido." }, { status: 400 });
  }
  await setOrgWhatsApp(orgId, e164 ?? "");
  return Response.json({
    ok: true,
    whatsappFrom: e164,
    message: e164 ? "WhatsApp configurado." : "WhatsApp desactivado: los avisos salen por email.",
  });
}
