import { actorOr401, bodyOf, respond } from "@/app/api/catalog/_http";
import { removeOrgInsurer, saveOrgInsurer, type SaveOrgInsurerInput } from "@/lib/domain/insurance";

/** `{ providerIds?, copay?, notes? }`: cambia con quién, el copago o la nota de una obra social. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const { id } = await ctx.params;
  const body = await bodyOf<SaveOrgInsurerInput>(req);
  return respond(await saveOrgInsurer(actor, { ...body, insurerId: id }));
}

/** El consultorio deja de atenderla. Los pacientes no cambian. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const { id } = await ctx.params;
  return respond(await removeOrgInsurer(actor, id));
}
