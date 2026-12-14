import { actorFromRequest } from "@/lib/auth/actor";
import { claimsFromRequest, sessionSetCookie, signSession } from "@/lib/auth/session";
import { createOwnOrganization } from "@/lib/domain/account";

/** Un consultorio más para quien ya está en el equipo de alguno: `{ name, address?, city?, phone? }`. */
export async function POST(req: Request) {
  const claims = claimsFromRequest(req);
  const actor = await actorFromRequest(req);
  if (!claims || !actor) return Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const r = await createOwnOrganization(actor, (await req.json().catch(() => ({}))) ?? {});
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: r.status });
  const next = { ...claims, activeOrgId: r.organizationId, role: r.role };
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionSetCookie(signSession(next)) } });
}
