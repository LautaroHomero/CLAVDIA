import { membershipsForUser } from "@/lib/db/repo";
import { claimsFromRequest, lastOrgSetCookie, sessionSetCookie, signSession } from "@/lib/auth/session";
import { hydrateActor } from "@/lib/auth/actor";

/** Staff with more than one organization can switch which one is active. */
export async function POST(req: Request) {
  const claims = claimsFromRequest(req);
  if (!claims || claims.role === "paciente") {
    return Response.json({ ok: false, error: "No tenés permiso para hacer esto." }, { status: 403 });
  }
  const { organizationId } = (await req.json()) as { organizationId?: string };
  const mems = await membershipsForUser(claims.userId);
  const mem = mems.find((m) => m.organizationId === organizationId);
  if (!mem) return Response.json({ ok: false, error: "No pertenecés a esa organización." }, { status: 400 });

  const next = { ...claims, activeOrgId: mem.organizationId, role: mem.role };
  // El consultorio elegido queda como el de entrada la próxima vez.
  const headers = new Headers({ "Set-Cookie": sessionSetCookie(signSession(next)) });
  headers.append("Set-Cookie", lastOrgSetCookie(mem.organizationId));
  return Response.json({ ok: true, actor: await hydrateActor(next) }, { headers });
}
