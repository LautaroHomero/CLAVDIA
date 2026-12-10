/* El QR de la cámara: el token firmado acota qué puede hacer el celular y vence. */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret";

const base = { k: "foto", o: "o1", p: "pa1", v: "pr1", u: "u1", t: "Botox", ar: "", an: "frente", s: "control", d: "2026-12-09", vis: true } as const;

test("el token de la cámara se firma y se lee igual", async () => {
  const { signLink, verifyLink } = await import("@/lib/auth/action-link");
  const t = signLink({ ...base, exp: Date.now() + 60_000 });
  const p = verifyLink(t);
  assert.ok(p && p.k === "foto" && p.p === "pa1" && p.v === "pr1" && p.t === "Botox");
});

test("un token vencido o alterado no sirve", async () => {
  const { signLink, verifyLink } = await import("@/lib/auth/action-link");
  assert.equal(verifyLink(signLink({ ...base, exp: Date.now() - 1 })), null);
  const t = signLink({ ...base, exp: Date.now() + 60_000 });
  const [body, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ ...base, p: "otro", exp: Date.now() + 60_000 })).toString("base64url");
  assert.equal(verifyLink(`${forged}.${sig}`), null);
  assert.equal(verifyLink(`${body}.x${sig}`), null);
});
