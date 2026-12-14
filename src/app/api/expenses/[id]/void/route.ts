import { voidExpense } from "@/lib/domain/expenses";
import { actorOr401, bodyOf, respond } from "../../../catalog/_http";

/** Anula un gasto: `{ reason }`. No se borra: queda con el motivo. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{ reason: string }>(req);
  return respond(await voidExpense(actor, (await ctx.params).id, b.reason ?? ""));
}
