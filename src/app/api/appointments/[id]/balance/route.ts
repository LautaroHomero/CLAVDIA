import { appointmentBalance } from "@/lib/domain/charges";
import { actorOr401, respond } from "../../../catalog/_http";

/** Para cobrar un turno: precio esperado, señas, lo ya cobrado, saldo y el renglón sugerido. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await appointmentBalance(actor, (await ctx.params).id));
}
