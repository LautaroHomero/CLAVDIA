import { cancelPaymentLink } from "@/lib/domain/payments";
import { actorOr401, respond } from "../../../catalog/_http";

/** Anula un link pendiente. Si igual lo pagan, el webhook registra el cobro: la plata ya entró. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await cancelPaymentLink(actor, (await ctx.params).id));
}
