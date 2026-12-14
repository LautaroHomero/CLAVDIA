import { voidCharge } from "@/lib/domain/charges";
import { actorOr401, bodyOf, respond } from "../../../catalog/_http";

/** Anula un cobro (y devuelve el stock que había descontado): `{ reason }`. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{ reason: string }>(req);
  return respond(await voidCharge(actor, (await ctx.params).id, b.reason ?? ""));
}
