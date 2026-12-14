import { actorFromRequest } from "@/lib/auth/actor";
import { audit } from "@/lib/audit";
import { getStaffProfile, updateOwnProfile, type Result } from "@/lib/domain/account";

const unauth = () => Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
const respond = <T extends object>(r: Result<T>) =>
  r.ok ? Response.json(r) : Response.json({ ok: false, error: r.error }, { status: r.status });

/** Mis datos (solo equipo). */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  return actor ? respond(await getStaffProfile(actor)) : unauth();
}

/** `{ name, email, phone, specialty?, password? }` — la contraseña actual solo si cambia email o teléfono. */
export async function PATCH(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return unauth();
  const r = await updateOwnProfile(actor, (await req.json().catch(() => ({}))) ?? {});
  if (r.ok && r.contactChanged) await audit({ action: "auth.contact_changed", userId: actor.userId, req });
  return respond(r);
}
