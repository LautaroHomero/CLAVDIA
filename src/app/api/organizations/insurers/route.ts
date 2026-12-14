import { actorOr401, bodyOf, respond } from "@/app/api/catalog/_http";
import { orgCoverage, saveOrgInsurer, type SaveOrgInsurerInput } from "@/lib/domain/insurance";

/** Con qué obras sociales atiende el consultorio activo, y de cuáles vienen sus pacientes. */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await orgCoverage(actor));
}

/** `{ insurerId? | name, kind?, providerIds?, copay?, notes? }`: suma (o actualiza) una obra social. */
export async function POST(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await saveOrgInsurer(actor, await bodyOf<SaveOrgInsurerInput>(req)));
}
