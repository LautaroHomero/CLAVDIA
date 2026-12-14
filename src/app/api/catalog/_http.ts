import { actorFromRequest } from "@/lib/auth/actor";
import type { Result } from "@/lib/domain/billing";
import type { Actor } from "@/lib/domain/types";

/** Helpers de los endpoints del catálogo, ventas y finanzas: la autorización de fondo vive en `domain/billing.ts`. */
export async function actorOr401(req: Request): Promise<Actor | Response> {
  const actor = await actorFromRequest(req);
  return actor ?? Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
}

export function respond<T extends object>(r: Result<T>): Response {
  return r.ok ? Response.json(r) : Response.json({ ok: false, error: r.error }, { status: r.status });
}

export async function bodyOf<T>(req: Request): Promise<Partial<T>> {
  return ((await req.json().catch(() => ({}))) ?? {}) as Partial<T>;
}
