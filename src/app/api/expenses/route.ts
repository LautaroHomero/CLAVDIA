import { createExpense, expensesList, type ExpenseInput } from "@/lib/domain/expenses";
import { actorOr401, bodyOf, respond } from "../catalog/_http";

/** Gastos de un rango: `?from=AAAA-MM-DD&to=AAAA-MM-DD` (por defecto, hoy). */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const q = new URL(req.url).searchParams;
  return respond(await expensesList(actor, q.get("from") ?? undefined, q.get("to") ?? undefined));
}

/** Registra un gasto: `{ date?, category, description?, amount, method?, providerId? }`. */
export async function POST(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await createExpense(actor, await bodyOf<ExpenseInput>(req)));
}
