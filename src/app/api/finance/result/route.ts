import { monthResult } from "@/lib/domain/expenses";
import { actorOr401, respond } from "../../catalog/_http";

/** Solo admin. Ingresos, gastos y resultado de un mes: `?month=AAAA-MM` (por defecto, el actual). */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await monthResult(actor, new URL(req.url).searchParams.get("month") ?? undefined));
}
