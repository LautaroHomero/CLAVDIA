import { pendingCollections } from "@/lib/domain/charges";
import { actorOr401, respond } from "../../catalog/_http";

/** Turnos atendidos sin cobrar: `?from=&to=` (por defecto, últimos 30 días). */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const q = new URL(req.url).searchParams;
  return respond(await pendingCollections(actor, q.get("from") ?? undefined, q.get("to") ?? undefined));
}
