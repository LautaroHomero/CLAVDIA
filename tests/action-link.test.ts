import { test } from "node:test";
import assert from "node:assert/strict";
import { signLink, verifyLink } from "@/lib/auth/action-link";

test("link de un toque: firma, vence y no se puede adulterar", () => {
  const t = signLink({ k: "turno", a: "appt_1", exp: Date.now() + 60_000 });
  assert.deepEqual(verifyLink(t), { k: "turno", a: "appt_1", exp: JSON.parse(Buffer.from(t.split(".")[0], "base64url").toString()).exp });

  const otro = Buffer.from(JSON.stringify({ k: "turno", a: "appt_2", exp: Date.now() + 60_000 })).toString("base64url");
  assert.equal(verifyLink(`${otro}.${t.split(".")[1]}`), null);

  assert.equal(verifyLink(signLink({ k: "turno", a: "appt_1", exp: Date.now() - 1 })), null);
  assert.equal(verifyLink("basura"), null);
});
