/*
 * Contraseñas: política (largo, obvias, datos propios), hash y verificación, y el login.
 * Un PIN viejo guardado como hash de 4 dígitos nunca debe poder entrar.
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";

let user: { id: string; role: string; patientId?: string; passwordHash: string } | undefined;
const failures: string[] = [];
mock.module("@/lib/audit", { namedExports: { audit: async () => {} } });
mock.module("@/lib/db/repo", {
  namedExports: {
    getUserByDni: async () => user,
    getUserByEmail: async () => user,
    membershipsForUser: async () => [],
  },
});
mock.module("@/lib/auth/actor", { namedExports: { hydrateActor: async () => ({ ok: true }) } });
mock.module("@/lib/auth/throttle", {
  namedExports: {
    clearFailures: async () => {},
    clientIp: () => "1.1.1.1",
    lockedForSeconds: async () => 0,
    lockMessage: () => "bloqueado",
    recordFailure: async ({ key }: { key: string }) => void failures.push(key),
  },
});

let pw: typeof import("@/lib/auth/password");
let login: typeof import("@/app/api/auth/login/route");
before(async () => {
  pw = await import("@/lib/auth/password");
  login = await import("@/app/api/auth/login/route");
});

const ctx = { dni: "30111222", email: "ana.gomez@mail.com", name: "Ana Gomez", phone: "54911 5555 1111" };
const reason = (p: string, c = ctx) => {
  const r = pw.checkPassword(p, c);
  return r.ok ? "ok" : r.error;
};

test("política: largo mínimo, y una frase larga alcanza sin mayúsculas ni símbolos", () => {
  assert.match(reason("corta123"), /al menos 12/);
  assert.equal(reason("caballo violeta cocina nube"), "ok");
  assert.equal(reason("x".repeat(129)), "La contraseña no puede pasar de 128 caracteres.");
  assert.match(reason(" caballo violeta cocina "), /espacios/);
});

test("política: rechaza las obvias, aunque lleven número o símbolo al final", () => {
  for (const p of ["Contraseña2024!!", "clave1234567890", "qwertyuiop12", "ClavdiaClavdia1".slice(0, 7) + "123456789", "aaaaaaaaaaaa", "123456789012", "abcdefghijkl"]) {
    assert.notEqual(reason(p), "ok", p);
  }
});

test("política: no con tu DNI, tu email, tu teléfono ni tu nombre", () => {
  assert.match(reason("mi documento 30111222 ok"), /DNI/);
  assert.match(reason("mi documento 30.111.222 ok"), /DNI/);
  assert.match(reason("ana.gomez es genial 2026"), /email/);
  assert.match(reason("llamame al 5555 1111 ya"), /teléfono/);
  assert.match(reason("vive en la casa de Gomez ahora"), /nombre/);
});

test("hash: ida y vuelta, sal distinta, formato versionado", async () => {
  const a = await pw.hashPassword("caballo violeta cocina nube");
  const b = await pw.hashPassword("caballo violeta cocina nube");
  assert.match(a, /^scrypt\$15\$8\$3\$/);
  assert.notEqual(a, b);
  assert.ok(await pw.verifyPassword("caballo violeta cocina nube", a));
  assert.ok(!(await pw.verifyPassword("caballo violeta cocina nubes", a)));
  assert.ok(pw.hasPassword(a));
});

test("un PIN viejo (hash de 4 dígitos) o una fila rara nunca verifican", async () => {
  const legacy = createHash("sha256").update("1234").digest("hex");
  assert.ok(!(await pw.verifyPassword("1234", legacy)));
  assert.ok(!(await pw.verifyPassword("1234", "")));
  assert.ok(!(await pw.verifyPassword("x", "scrypt$30$8$3$AAAA$AAAA")), "costo fuera de rango: no agota la memoria");
  assert.ok(!pw.hasPassword(legacy));
});

const post = async (body: object) => {
  const res = await login.POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as { ok: boolean; error?: string } };
};

test("login: entra con la contraseña; el PIN viejo y las apps viejas, no", async () => {
  user = { id: "u1", role: "paciente", patientId: "pat_1", passwordHash: await pw.hashPassword("caballo violeta cocina nube") };
  assert.equal((await post({ identifier: "30111222", password: "caballo violeta cocina nube" })).status, 200);
  assert.equal((await post({ identifier: "30111222", password: "otra cosa bien larga" })).status, 401);

  user = { id: "u2", role: "paciente", patientId: "pat_2", passwordHash: createHash("sha256").update("1234").digest("hex") };
  assert.equal((await post({ identifier: "30111222", password: "1234" })).status, 401);
  assert.equal((await post({ identifier: "30111222", pin: "1234" })).status, 426, "app vieja: se le pide actualizar");
});

test("login: misma respuesta si la cuenta no existe, y tope de largo antes de hashear", async () => {
  user = { id: "u1", role: "paciente", passwordHash: await pw.hashPassword("caballo violeta cocina nube") };
  const mala = await post({ identifier: "30111222", password: "no es esta contraseña" });
  user = undefined;
  const inexistente = await post({ identifier: "99999999", password: "no es esta contraseña" });
  assert.deepEqual(mala, inexistente);
  assert.equal((await post({ identifier: "30111222", password: "x".repeat(5000) })).status, 401);
});
