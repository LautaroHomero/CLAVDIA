import type { StaffRole } from "@/lib/domain/types";
import { updateCatalogRoles } from "@/lib/domain/billing";
import { actorOr401, bodyOf, respond } from "../_http";

/** Solo admin: `{ roles }` = qué roles, además del admin, pueden editar el catálogo y anular ventas. */
export async function PATCH(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{ roles: StaffRole[] }>(req);
  return respond(await updateCatalogRoles(actor, b.roles as StaffRole[]));
}
