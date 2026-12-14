import { actorFromRequest } from "@/lib/auth/actor";
import { getOrgProfile, updateOrgProfile, type Result } from "@/lib/domain/account";

const unauth = () => Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
const respond = <T extends object>(r: Result<T>) =>
  r.ok ? Response.json(r) : Response.json({ ok: false, error: r.error }, { status: r.status });

/** Datos del consultorio activo. */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  return actor ? respond(await getOrgProfile(actor)) : unauth();
}

/** `{ name, address, city, phone, hours }`. Solo quien administra. */
export async function PATCH(req: Request) {
  const actor = await actorFromRequest(req);
  return actor ? respond(await updateOrgProfile(actor, (await req.json().catch(() => ({}))) ?? {})) : unauth();
}
