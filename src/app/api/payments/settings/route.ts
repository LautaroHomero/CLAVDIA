import { paymentSettings, updateDepositPolicy } from "@/lib/domain/payments";
import type { DepositPolicy } from "@/lib/db/payments-repo";
import { actorOr401, bodyOf, respond } from "../../catalog/_http";

/** Estado de Mercado Pago del consultorio y su política de seña online. */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await paymentSettings(actor));
}

/** Solo admin: `{ mode: "off"|"required", type: "percent"|"fixed", value }`. */
export async function PATCH(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await updateDepositPolicy(actor, await bodyOf<DepositPolicy>(req)));
}
