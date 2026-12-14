/*
 * Cobros: el importe final lo define quien cobra (puede diferir del precio de lista, incluso $0),
 * la seña va antes de atender y no se cobra un turno cancelado. Sin base: la lógica pura.
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";

const noop = async () => undefined;
const stubs = (names: string[]) => Object.fromEntries(names.map((n) => [n, noop]));
mock.module("@/lib/db/charges-repo", {
  namedExports: {
    CHARGE_METHODS: ["efectivo", "transferencia", "tarjeta", "mercadopago", "otro"],
    ...stubs(["chargesForAppointment", "financeSummary", "getCharge", "insertCharge", "listCharges", "listPendingCollections", "markChargeVoided"]),
  },
});
mock.module("@/lib/db/billing-repo", { namedExports: stubs(["catalogItemForReason", "getCatalogItem"]) });
mock.module("@/lib/db/repo", { namedExports: stubs(["getAppointment", "getProvider", "patientInOrg"]) });
mock.module("@/lib/db/stock-repo", { namedExports: stubs(["consumeStockFefo", "getStockItem", "restoreStockForCharge"]) });
mock.module("@/lib/domain/billing", { namedExports: stubs(["canEditCatalog"]) });
mock.module("@/lib/domain/scheduling", { namedExports: stubs(["moveAppointmentFlow"]) });

let m: typeof import("@/lib/domain/charges");
before(async () => {
  m = await import("@/lib/domain/charges");
});

const consulta = { id: "pli_c", name: "Consulta", kind: "consulta" as const, amount: 20000, active: true, providerId: "prov_a" };
const crema = { id: "pli_k", name: "Crema", kind: "producto" as const, amount: 8000, active: true, providerId: null };
const catalog = new Map([consulta, crema].map((i) => [i.id, i]));

test("sin importe, un renglón del catálogo cobra precio de lista × cantidad", () => {
  const r = m.buildLines([{ itemId: "pli_k", quantity: 2 }], catalog, null);
  assert.ok(r.ok);
  assert.deepEqual(r.lines[0], { itemId: "pli_k", name: "Crema", kind: "producto", quantity: 2, listPrice: 8000, amount: 16000 });
});

test("quien cobra define el importe final, incluso $0, y se guarda el precio de lista", () => {
  const r = m.buildLines([{ itemId: "pli_c", amount: 0 }], catalog, "prov_a");
  assert.ok(r.ok);
  assert.equal(r.lines[0].amount, 0);
  assert.equal(r.lines[0].listPrice, 20000);
});

test("un renglón libre necesita nombre e importe", () => {
  assert.equal(m.buildLines([{ name: "Curación", amount: 5000 }], catalog, null).ok, true);
  assert.equal(m.buildLines([{ name: "Curación" }], catalog, null).ok, false);
  assert.equal(m.buildLines([{ amount: 5000 }], catalog, null).ok, false);
});

test("no se usa el precio propio de otro profesional ni un ítem inexistente", () => {
  assert.equal(m.buildLines([{ itemId: "pli_c" }], catalog, "prov_b").ok, false);
  assert.equal(m.buildLines([{ itemId: "pli_x" }], catalog, null).ok, false);
});

test("importes y cantidades inválidos se rechazan; un cobro vacío también", () => {
  assert.equal(m.buildLines([{ itemId: "pli_k", amount: -1 }], catalog, null).ok, false);
  assert.equal(m.buildLines([{ itemId: "pli_k", amount: 10.5 }], catalog, null).ok, false);
  assert.equal(m.buildLines([{ itemId: "pli_k", quantity: 0 }], catalog, null).ok, false);
  assert.equal(m.buildLines([], catalog, null).ok, false);
});

test("seña solo antes de atender; no se cobra un turno cancelado o ausente", () => {
  assert.equal(m.chargeAllowed("seña", "scheduled"), null);
  assert.notEqual(m.chargeAllowed("seña", "completed"), null);
  for (const s of ["scheduled", "in-progress", "completed"] as const) assert.equal(m.chargeAllowed("cobro", s), null);
  for (const s of ["cancelled", "no-show"] as const) assert.notEqual(m.chargeAllowed("cobro", s), null);
});
