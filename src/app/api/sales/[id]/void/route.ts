import { voidSale } from "@/lib/domain/billing";
import { actorOr401, bodyOf, respond } from "../../../prices/_http";

/** Anula una venta (y devuelve el stock): `{ reason }`. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{ reason: string }>(req);
  return respond(await voidSale(actor, (await ctx.params).id, b.reason ?? ""));
}
