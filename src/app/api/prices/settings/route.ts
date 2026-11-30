import type { StaffRole } from "@/lib/domain/types";
import { updatePricingRoles } from "@/lib/domain/billing";
import { actorOr401, bodyOf, respond } from "../_http";

/** Solo admin: `{ roles }` = qué roles, además del admin, pueden cambiar precios y anular ventas. */
export async function PATCH(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{ roles: StaffRole[] }>(req);
  return respond(await updatePricingRoles(actor, b.roles as StaffRole[]));
}
