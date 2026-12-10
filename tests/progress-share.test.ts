/* Compartir fotos con el paciente: opt-in por foto, vencimiento y revocación. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseShareRequest, shareExpiry, shareUsable, watermarkText } from "@/lib/domain/progress-share";

test("hay que elegir fotos, de a lo sumo 12, y solo ids de foto válidos", () => {
  assert.ok(!parseShareRequest({}).ok);
  assert.ok(!parseShareRequest({ photoIds: ["../etc", 5, "x"] }).ok);
  assert.ok(!parseShareRequest({ photoIds: Array.from({ length: 13 }, (_, i) => `ph_${i}`) }).ok);
  const r = parseShareRequest({ photoIds: ["ph_a", "ph_a", "ph_b"], consent: true });
  assert.ok(r.ok && r.value.photoIds.length === 2 && r.value.days === 7 && r.value.consent);
});

test("el enlace dura 1, 7 o 30 días y nada más", () => {
  for (const d of [1, 7, 30]) assert.ok(parseShareRequest({ photoIds: ["ph_a"], days: d }).ok);
  for (const d of [0, 2, 365, "x"]) assert.ok(!parseShareRequest({ photoIds: ["ph_a"], days: d }).ok);
  assert.equal(shareExpiry(Date.parse("2026-12-09T12:00:00Z"), 7), "2026-12-16T12:00:00.000Z");
});

test("un enlace vencido o revocado no abre", () => {
  const live = { revokedAt: null, expiresAt: "2026-12-16T12:00:00.000Z" };
  assert.ok(shareUsable(live, "2026-12-10T00:00:00.000Z"));
  assert.ok(!shareUsable(live, "2026-12-17T00:00:00.000Z"));
  assert.ok(!shareUsable({ ...live, revokedAt: "2026-12-10T00:00:00.000Z" }, "2026-12-10T01:00:00.000Z"));
});

test("la marca de agua nombra el consultorio y el vencimiento", () => {
  const t = watermarkText("Consultorio Sur", "2026-12-16T12:00:00.000Z");
  assert.match(t, /Consultorio Sur/);
  assert.match(t, /SOLO PARA EL PACIENTE/);
  assert.match(t, /16\/12\/2026/);
});

test("el token del enlace no sirve para otra cosa y vence con el enlace", async () => {
  process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret";
  const { signLink, verifyLink } = await import("@/lib/auth/action-link");
  const p = verifyLink(signLink({ k: "share", i: "sh_1", exp: Date.now() + 60_000 }));
  assert.ok(p && p.k === "share" && p.i === "sh_1");
  assert.equal(verifyLink(signLink({ k: "share", i: "sh_1", exp: Date.now() - 1 })), null);
});

test("la migración 0032 guarda las fotos elegidas y permite revocar", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync("src/lib/db/migrations/0032_photo_shares.sql", "utf8");
  assert.match(sql, /photo_ids\s+TEXT NOT NULL/);
  assert.match(sql, /revoked_at\s+TEXT/);
});
