/* Cliente de Mercado Pago (sin red): firma de los avisos y comisión de Klavdia. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { marketplaceFee, verifyWebhookSignature } from "@/lib/payments/mercadopago";

const secret = "s3cr3t";
const ts = "1700000000";
const sign = (manifest: string) => createHmac("sha256", secret).update(manifest).digest("hex");

test("firma válida con la misma cuenta que hace Mercado Pago", () => {
  const v1 = sign(`id:123;request-id:req-1;ts:${ts};`);
  assert.equal(verifyWebhookSignature({ signature: `ts=${ts},v1=${v1}`, requestId: "req-1", dataId: "123", secret }), true);
});

test("firma inválida: otro request-id, otro pago, sin firma o mal formada", () => {
  const v1 = sign(`id:123;request-id:req-1;ts:${ts};`);
  assert.equal(verifyWebhookSignature({ signature: `ts=${ts},v1=${v1}`, requestId: "req-2", dataId: "123", secret }), false);
  assert.equal(verifyWebhookSignature({ signature: `ts=${ts},v1=${v1}`, requestId: "req-1", dataId: "124", secret }), false);
  assert.equal(verifyWebhookSignature({ signature: null, requestId: "req-1", dataId: "123", secret }), false);
  assert.equal(verifyWebhookSignature({ signature: "basura", requestId: "req-1", dataId: "123", secret }), false);
});

test("comisión de Klavdia: 0 por defecto, porcentaje redondeado hacia abajo", () => {
  delete process.env.MP_MARKETPLACE_FEE_PERCENT;
  assert.equal(marketplaceFee(20000), 0);
  process.env.MP_MARKETPLACE_FEE_PERCENT = "2.5";
  assert.equal(marketplaceFee(20001), 500);
  delete process.env.MP_MARKETPLACE_FEE_PERCENT;
});
