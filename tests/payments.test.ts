/*
 * Cobros online: cuánto es la seña, la política que carga el admin, el `state` del OAuth, la firma de
 * los avisos de Mercado Pago y que un pago se cobre una sola vez y por el monto correcto.
 */
import { before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

process.env.AUTH_SECRET = "x".repeat(40);
const noop = async () => undefined;
const stubs = (names: string[]) => Object.fromEntries(names.map((n) => [n, noop]));

type Intent = { id: string; organizationId: string; kind: "seña" | "cobro"; amount: number; chargeId: string | null; status: string; appointmentId: string | null; patientId: string | null; providerId: string | null; lines: unknown[] };
const intents = new Map<string, Intent>();
const charges: { lines: unknown[]; method: string }[] = [];
let payment = { id: "999", status: "approved", amount: 5000, currency: "ARS", externalReference: "pin_1" as string | null };

mock.module("@/lib/db/payments-repo", {
  namedExports: {
    ...stubs(["cancelIntent", "deletePaymentAccount", "getDepositPolicy", "insertIntent", "listIntents", "pendingIntentForAppointment", "savePaymentAccount", "setDepositPolicy", "setIntentPreference", "setPaymentHold"]),
    getPaymentAccount: async () => ({ accessToken: "tok", refreshToken: "r", expiresAt: new Date(Date.now() + 100 * 86_400_000).toISOString(), connectedBy: "u" }),
    getIntent: async (id: string) => intents.get(id),
    claimIntent: async (id: string) => {
      const i = intents.get(id);
      if (!i || i.status === "approved" || i.chargeId) return false;
      i.status = "approved";
      return true;
    },
    setIntentCharge: async (id: string, chargeId: string) => {
      intents.get(id)!.chargeId = chargeId;
    },
  },
});
mock.module("@/lib/payments/mercadopago", {
  namedExports: {
    mpConfigured: () => true,
    getPayment: async () => payment,
    ...stubs(["authorizationUrl", "exchangeCode", "refreshTokens", "createPreference"]),
    verifyWebhookSignature: () => true,
  },
});
mock.module("@/lib/domain/charges", {
  namedExports: {
    prepareCharge: noop,
    commitCharge: async (_org: string, _who: unknown, v: { lines: unknown[]; method: string }) => {
      charges.push({ lines: v.lines, method: v.method });
      return { ok: true, chargeId: `chg_${charges.length}`, total: 0 };
    },
  },
});
mock.module("@/lib/db/billing-repo", { namedExports: stubs(["getCatalogItem", "catalogItemForReason"]) });
mock.module("@/lib/db/repo", { namedExports: { ...stubs(["cancelAppointmentById"]), getAppointment: async () => undefined } });
mock.module("@/lib/domain/appointment-notifications", { namedExports: stubs(["notifyAppointmentBooked"]) });

let m: typeof import("@/lib/domain/payments");
before(async () => {
  m = await import("@/lib/domain/payments");
});
beforeEach(() => {
  intents.clear();
  charges.length = 0;
  intents.set("pin_1", { id: "pin_1", organizationId: "org_1", kind: "cobro", amount: 5000, chargeId: null, status: "pending", appointmentId: null, patientId: null, providerId: null, lines: [{ name: "Consulta", amount: 5000 }] });
  payment = { id: "999", status: "approved", amount: 5000, currency: "ARS", externalReference: "pin_1" };
});

test("seña: porcentaje o fijo, nunca más que el precio; apagada o precio 0 = no se pide", () => {
  assert.equal(m.depositAmount({ mode: "required", type: "percent", value: 30 }, 20000), 6000);
  assert.equal(m.depositAmount({ mode: "required", type: "fixed", value: 5000 }, 20000), 5000);
  assert.equal(m.depositAmount({ mode: "required", type: "fixed", value: 50000 }, 20000), 20000);
  assert.equal(m.depositAmount({ mode: "off", type: "fixed", value: 5000 }, 20000), 0);
  assert.equal(m.depositAmount({ mode: "required", type: "percent", value: 30 }, 0), 0);
});

test("política de seña: valores inválidos se rechazan", () => {
  assert.equal(typeof m.validDepositPolicy({ mode: "required", type: "percent", value: 150 }), "string");
  assert.equal(typeof m.validDepositPolicy({ mode: "required", type: "fixed", value: 0 }), "string");
  assert.equal(typeof m.validDepositPolicy({ mode: "required", type: "fixed", value: 1.5 }), "string");
  assert.deepEqual(m.validDepositPolicy({ mode: "off", type: "percent", value: 0 }), { mode: "off", type: "percent", value: 0 });
});

test("state del OAuth: firmado, no se puede tocar", () => {
  const s = m.signConnectState("org_1", "u_1");
  assert.deepEqual(m.verifyConnectState(s), { orgId: "org_1", userId: "u_1" });
  const [body] = s.split(".");
  const forged = `${Buffer.from(JSON.stringify({ o: "org_2", u: "u_1", exp: Date.now() + 60_000 })).toString("base64url")}.${s.split(".")[1]}`;
  assert.equal(m.verifyConnectState(forged), null);
  assert.equal(m.verifyConnectState(`${body}.x`), null);
});

test("un pago aprobado se cobra una sola vez, con medio Mercado Pago", async () => {
  assert.equal((await m.handlePaymentNotification("org_1", "999")).result, "cobrado");
  assert.equal((await m.handlePaymentNotification("org_1", "999")).result, "ya-cobrado");
  assert.equal(charges.length, 1);
  assert.equal(charges[0].method, "mercadopago");
});

test("no se cobra: pago pendiente, monto distinto, otro consultorio o referencia desconocida", async () => {
  payment = { ...payment, status: "pending" };
  assert.equal((await m.handlePaymentNotification("org_1", "999")).result, "estado-pending");
  payment = { ...payment, status: "approved", amount: 100 };
  assert.equal((await m.handlePaymentNotification("org_1", "999")).result, "monto-distinto");
  payment = { ...payment, amount: 5000 };
  assert.equal((await m.handlePaymentNotification("org_2", "999")).result, "intento-desconocido");
  payment = { ...payment, externalReference: "pin_x" };
  assert.equal((await m.handlePaymentNotification("org_1", "999")).result, "intento-desconocido");
  assert.equal(charges.length, 0);
});

test("un link anulado que igual se pagó también se cobra (la plata ya entró)", async () => {
  intents.get("pin_1")!.status = "cancelled";
  assert.equal((await m.handlePaymentNotification("org_1", "999")).result, "cobrado");
});
