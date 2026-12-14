/*
 * Gastos: validación, permisos (los mismos que anular cobros) y el resultado del mes (solo admin).
 * Sin base: los repos van mockeados.
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";

let canEdit = true;
const inserted: unknown[] = [];
mock.module("@/lib/db/charges-repo", {
  namedExports: { CHARGE_METHODS: ["efectivo", "transferencia", "tarjeta", "mercadopago", "otro"] },
});
mock.module("@/lib/db/expenses-repo", {
  namedExports: {
    getExpense: async (_org: string, id: string) => (id === "exp_1" ? { id } : undefined),
    insertExpense: async (orgId: string, v: unknown) => {
      inserted.push({ orgId, v });
      return "exp_new";
    },
    listExpenses: async () => [],
    markExpenseVoided: async () => true,
    periodTotals: async (_org: string, from: string, to: string) => ({
      income: 500_000,
      expenses: 620_000,
      byCategory: [{ category: "alquiler", total: 620_000 }],
      from,
      to,
    }),
  },
});
mock.module("@/lib/db/repo", {
  namedExports: {
    getProvider: async (id: string) => (id === "prov_a" ? { id, organizationId: "org_1" } : { id, organizationId: "org_2" }),
  },
});
mock.module("@/lib/domain/billing", { namedExports: { canEditCatalog: async () => canEdit } });

let m: typeof import("@/lib/domain/expenses");
before(async () => {
  m = await import("@/lib/domain/expenses");
});

type Actor = import("@/lib/domain/types").Actor;
const staff = (canAdmin = false) =>
  ({
    userId: "u1",
    name: "Recepción",
    role: "recepcion",
    activeOrg: { id: "org_1", name: "Consultorio", role: "recepcion", canAdmin },
    orgs: [],
  }) as unknown as Actor;
const paciente = { userId: "u2", name: "P", role: "paciente", patientId: "pat_1", orgs: [] } as unknown as Actor;

test("un gasto necesita categoría e importe entero mayor a cero", () => {
  const today = "2026-12-14";
  assert.equal(m.validateExpense({ amount: 1000 }, today).ok, false);
  assert.equal(m.validateExpense({ category: "insumos", amount: 0 }, today).ok, false);
  assert.equal(m.validateExpense({ category: "insumos", amount: 10.5 }, today).ok, false);
  const ok = m.validateExpense({ category: "insumos", amount: 12000 }, today);
  assert.ok(ok.ok);
  assert.equal(ok.value.date, today);
  assert.equal(ok.value.method, "efectivo");
});

test("no se cargan gastos a futuro; «otros» pide detalle", () => {
  const today = "2026-12-14";
  assert.equal(m.validateExpense({ category: "alquiler", amount: 1, date: "2026-12-15" }, today).ok, false);
  assert.equal(m.validateExpense({ category: "otros", amount: 1 }, today).ok, false);
  assert.ok(m.validateExpense({ category: "otros", amount: 1, description: "Cerrajero" }, today).ok);
  assert.equal(m.validateExpense({ category: "alquiler", amount: 1, method: "cheque" }, today).ok, false);
});

test("un paciente o alguien sin permiso de precios no ve ni carga gastos", async () => {
  assert.equal((await m.createExpense(paciente, { category: "insumos", amount: 1 })).ok, false);
  canEdit = false;
  const r = await m.expensesList(staff());
  canEdit = true;
  assert.ok(!r.ok && r.status === 403);
});

test("el gasto queda en el consultorio activo y solo con un profesional de ahí", async () => {
  inserted.length = 0;
  const ok = await m.createExpense(staff(), { category: "honorarios", amount: 50000, providerId: "prov_a" });
  assert.ok(ok.ok);
  assert.equal((inserted[0] as { orgId: string }).orgId, "org_1");
  const bad = await m.createExpense(staff(), { category: "honorarios", amount: 50000, providerId: "prov_x" });
  assert.equal(bad.ok, false);
});

test("anular pide motivo", async () => {
  assert.equal((await m.voidExpense(staff(), "exp_1", "  ")).ok, false);
  assert.ok((await m.voidExpense(staff(), "exp_1", "Se cargó dos veces")).ok);
  const missing = await m.voidExpense(staff(), "exp_x", "x");
  assert.ok(!missing.ok && missing.status === 404);
});

test("el resultado del mes es solo para el admin y puede dar negativo", async () => {
  assert.equal((await m.monthResult(staff(false))).ok, false);
  const r = await m.monthResult(staff(true), "2026-02");
  assert.ok(r.ok);
  assert.equal(r.result.net, -120_000);
  assert.equal(r.result.byCategory[0].label, "Alquiler y expensas");
  assert.equal((await m.monthResult(staff(true), "2026-13")).ok, false);
});
