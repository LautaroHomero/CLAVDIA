import { priceHistory } from "@/lib/domain/billing";
import { actorOr401, respond } from "../../_http";

/** Historial de cambios de importe de una práctica o producto. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await priceHistory(actor, (await ctx.params).id));
}
