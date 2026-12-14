import { randomUUID } from "node:crypto";
import { realNowIso } from "@/lib/domain/clock";
import type { ChargeMethod } from "./charges-repo";
import { getSql } from "./connection";

/**
 * Gastos del consultorio. Autorización y validación: `src/lib/domain/expenses.ts`.
 * Toda query filtra por `organization_id`. Importes en pesos enteros.
 */

type Row = Record<string, unknown>;

export type ExpenseCategory =
  | "alquiler"
  | "sueldos"
  | "honorarios"
  | "insumos"
  | "servicios"
  | "impuestos"
  | "mantenimiento"
  | "equipamiento"
  | "publicidad"
  | "otros";

export interface Expense {
  id: string;
  date: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  method: ChargeMethod;
  providerId: string | null;
  providerName: string | null;
  status: "paid" | "voided";
  createdBy: string;
  createdByName: string;
  createdAt: string;
  voidReason: string | null;
}

const toExpense = (r: Row): Expense => ({
  id: r.id as string,
  date: r.date as string,
  category: r.category as ExpenseCategory,
  description: (r.description as string) ?? "",
  amount: Number(r.amount),
  method: r.method as ChargeMethod,
  providerId: (r.provider_id as string) ?? null,
  providerName: (r.provider_name as string) ?? null,
  status: r.status as Expense["status"],
  createdBy: r.created_by as string,
  createdByName: r.created_by_name as string,
  createdAt: r.created_at as string,
  voidReason: (r.void_reason as string) ?? null,
});

export async function insertExpense(
  orgId: string,
  v: { date: string; category: ExpenseCategory; description: string; amount: number; method: ChargeMethod; providerId: string | null },
  who: { id: string; name: string },
): Promise<string> {
  const id = `exp_${randomUUID().slice(0, 8)}`;
  await getSql()`
    INSERT INTO expenses (id, organization_id, date, category, description, amount, method, provider_id, created_by, created_by_name, created_at)
    VALUES (${id}, ${orgId}, ${v.date}, ${v.category}, ${v.description}, ${v.amount}, ${v.method}, ${v.providerId},
            ${who.id}, ${who.name}, ${realNowIso()})`;
  return id;
}

export async function listExpenses(orgId: string, from: string, to: string, limit = 500): Promise<Expense[]> {
  const rows = (await getSql()`
    SELECT e.*, p.name AS provider_name
    FROM expenses e LEFT JOIN providers p ON p.id = e.provider_id
    WHERE e.organization_id = ${orgId} AND e.date BETWEEN ${from} AND ${to}
    ORDER BY e.date DESC, e.created_at DESC
    LIMIT ${limit}`) as unknown as Row[];
  return rows.map(toExpense);
}

export async function markExpenseVoided(orgId: string, id: string, reason: string, who: { id: string }): Promise<boolean> {
  const rows = await getSql()`
    UPDATE expenses SET status = 'voided', voided_at = ${realNowIso()}, voided_by = ${who.id}, void_reason = ${reason}
    WHERE organization_id = ${orgId} AND id = ${id} AND status = 'paid'
    RETURNING id`;
  return rows.length > 0;
}

export async function getExpense(orgId: string, id: string): Promise<Expense | undefined> {
  const [r] = (await getSql()`
    SELECT e.*, p.name AS provider_name
    FROM expenses e LEFT JOIN providers p ON p.id = e.provider_id
    WHERE e.organization_id = ${orgId} AND e.id = ${id}`) as unknown as Row[];
  return r ? toExpense(r) : undefined;
}

/** Ingresos (cobros no anulados) y gastos (no anulados) de un rango, con los gastos por categoría. */
export async function periodTotals(
  orgId: string,
  from: string,
  to: string,
): Promise<{ income: number; expenses: number; byCategory: { category: ExpenseCategory; total: number }[] }> {
  const sql = getSql();
  const [inc] = (await sql`
    SELECT COALESCE(sum(total), 0) AS total FROM charges
    WHERE organization_id = ${orgId} AND status = 'paid' AND substr(created_at, 1, 10) BETWEEN ${from} AND ${to}`) as unknown as Row[];
  const cats = (await sql`
    SELECT category, sum(amount) AS total FROM expenses
    WHERE organization_id = ${orgId} AND status = 'paid' AND date BETWEEN ${from} AND ${to}
    GROUP BY category ORDER BY sum(amount) DESC`) as unknown as Row[];
  const byCategory = cats.map((r) => ({ category: r.category as ExpenseCategory, total: Number(r.total) }));
  return { income: Number(inc?.total ?? 0), expenses: byCategory.reduce((n, c) => n + c.total, 0), byCategory };
}
