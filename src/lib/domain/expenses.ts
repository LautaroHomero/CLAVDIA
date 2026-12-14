import { CHARGE_METHODS, type ChargeMethod } from "@/lib/db/charges-repo";
import {
  getExpense,
  insertExpense,
  listExpenses,
  markExpenseVoided,
  periodTotals,
  type Expense,
  type ExpenseCategory,
} from "@/lib/db/expenses-repo";
import { getProvider } from "@/lib/db/repo";
import { canEditCatalog } from "./billing";
import { EXPENSE_CATEGORIES } from "./expense-categories";
import { todayIso } from "./clock";
import type { Actor } from "./types";

/**
 * Gastos del consultorio: lo que sale. Con los cobros (`charges.ts`) dan el resultado.
 *
 * Quién puede qué: cargar, ver y anular gastos lo hacen los mismos que manejan precios y anulan
 * cobros (el admin y los roles que habilite; recepción por defecto). El resultado del mes
 * (ingresos − gastos de todo el consultorio) es solo para el admin, como el resumen de ingresos.
 */

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };
const fail = (error: string, status = 400): { ok: false; error: string; status: number } => ({ ok: false, error, status });

export type { Expense, ExpenseCategory };
export { EXPENSE_CATEGORIES };

const CATEGORY_IDS = new Set(EXPENSE_CATEGORIES.map((c) => c.id));

const MAX_AMOUNT = 1_000_000_000;
const clean = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");
const ymd = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);

async function editCtx(actor: Actor): Promise<Result<{ orgId: string }>> {
  if (actor.role === "paciente" || !actor.activeOrg) return fail("Solo el equipo del consultorio maneja gastos.", 403);
  if (!(await canEditCatalog(actor))) return fail("No tenés permiso para ver ni cargar gastos. Pedile a un administrador.", 403);
  return { ok: true, orgId: actor.activeOrg.id };
}

export interface ExpenseInput {
  date?: string;
  category?: string;
  description?: string;
  amount?: number;
  method?: string;
  providerId?: string | null;
}

/** Valida un gasto. Pura: la usan `createExpense` y los tests. */
export function validateExpense(
  v: ExpenseInput,
  today: string,
): Result<{ value: { date: string; category: ExpenseCategory; description: string; amount: number; method: ChargeMethod } }> {
  const date = v.date === undefined || v.date === "" ? today : ymd(v.date);
  if (!date) return fail("Fecha inválida: usá AAAA-MM-DD.");
  if (date > today) return fail("El gasto no puede ser de una fecha futura.");
  const category = v.category as ExpenseCategory;
  if (!CATEGORY_IDS.has(category)) return fail("Elegí una categoría.");
  const amount = v.amount;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) {
    return fail("El importe tiene que ser en pesos, sin centavos y mayor a cero.");
  }
  const method = (v.method ?? "efectivo") as ChargeMethod;
  if (!CHARGE_METHODS.includes(method)) return fail("Medio de pago inválido.");
  const description = clean(v.description).slice(0, 200);
  if (category === "otros" && !description) return fail("Contá en una línea qué fue el gasto.");
  return { ok: true, value: { date, category, description, amount, method } };
}

export async function createExpense(actor: Actor, v: ExpenseInput): Promise<Result<{ expenseId: string }>> {
  const ctx = await editCtx(actor);
  if (!ctx.ok) return ctx;
  const r = validateExpense(v, todayIso());
  if (!r.ok) return r;
  let providerId: string | null = null;
  if (v.providerId) {
    const p = await getProvider(v.providerId);
    if (!p || p.organizationId !== ctx.orgId) return fail("Ese profesional no es de este consultorio.");
    providerId = p.id;
  }
  const expenseId = await insertExpense(ctx.orgId, { ...r.value, providerId }, { id: actor.userId, name: actor.name });
  return { ok: true, expenseId };
}

/** Gastos de un rango (por defecto, hoy). */
export async function expensesList(actor: Actor, from?: string, to?: string): Promise<Result<{ expenses: Expense[] }>> {
  const ctx = await editCtx(actor);
  if (!ctx.ok) return ctx;
  const f = from === undefined ? todayIso() : ymd(from);
  const t = to === undefined ? f : ymd(to);
  if (!f || !t || f > t) return fail("Fechas inválidas: usá AAAA-MM-DD.");
  return { ok: true, expenses: await listExpenses(ctx.orgId, f, t) };
}

export async function voidExpense(actor: Actor, id: string, reason: string): Promise<Result<object>> {
  const ctx = await editCtx(actor);
  if (!ctx.ok) return ctx;
  const why = clean(reason);
  if (!why) return fail("Indicá el motivo de la anulación.");
  if (!(await getExpense(ctx.orgId, id))) return fail("Gasto no encontrado.", 404);
  if (!(await markExpenseVoided(ctx.orgId, id, why, { id: actor.userId }))) return fail("Ese gasto ya estaba anulado.", 409);
  return { ok: true };
}

export interface MonthResult {
  month: string;
  income: number;
  expenses: number;
  net: number;
  byCategory: { category: ExpenseCategory; label: string; total: number }[];
}

/** Ingresos, gastos y resultado de un mes (`AAAA-MM`, por defecto el actual). Solo el admin. */
export async function monthResult(actor: Actor, month?: string): Promise<Result<{ result: MonthResult }>> {
  if (actor.role === "paciente" || !actor.activeOrg?.canAdmin) return fail("El resultado del mes es solo para administradores.", 403);
  const m = month ?? todayIso().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return fail("Mes inválido: usá AAAA-MM.");
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const t = await periodTotals(actor.activeOrg.id, `${m}-01`, `${m}-${String(last).padStart(2, "0")}`);
  const label = new Map(EXPENSE_CATEGORIES.map((c) => [c.id, c.label]));
  return {
    ok: true,
    result: {
      month: m,
      income: t.income,
      expenses: t.expenses,
      net: t.income - t.expenses,
      byCategory: t.byCategory.map((c) => ({ ...c, label: label.get(c.category) ?? c.category })),
    },
  };
}
