import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { sessionClearCookie } from "@/lib/auth/session";
import { revokeSessions } from "@/lib/db/repo";

/** `{ all: true }` además revoca las sesiones abiertas en los demás dispositivos. */
export async function POST(req: Request) {
  const { all } = (await req.json().catch(() => ({}))) as { all?: boolean };
  if (all) {
    const actor = await actorFromRequest(req);
    if (actor) {
      await revokeSessions(actor.userId);
      await audit({ action: "auth.logout_all", actor, req });
    }
  }
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionClearCookie() } });
}
