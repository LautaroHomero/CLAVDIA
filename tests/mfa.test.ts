/*
 * Segundo factor (TOTP) para el equipo: vectores del RFC 6238, login en dos pasos, un código no se
 * reutiliza, el contador de intentos no se reinicia con solo la contraseña, y quien no lo activó
 * no puede usar nada hasta hacerlo.
 */
import { before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

process.env.AUTH_SECRET = "test-secret-test-secret-test-secret";
delete process.env.MFA_REQUIRED;

interface U { id: string; role: string; patientId?: string; passwordHash: string; mfaEnabled?: boolean; name: string; email: string; sessionsValidAfter?: number }
let user: U;
let totp = { secret: "" as string | null, enabled: false, lastStep: null as number | null };
const calls: string[] = [];
let stepClaimable = true;
let recoveryOk = true;

mock.module("@/lib/audit", { namedExports: { audit: async (e: { action: string }) => void calls.push(`audit:${e.action}`) } });
mock.module("@/lib/auth/throttle", {
  namedExports: {
    clearFailures: async () => void calls.push("clearFailures"),
    clientIp: () => "1.1.1.1",
    lockedForSeconds: async () => 0,
    lockMessage: () => "bloqueado",
    recordFailure: async ({ key }: { key: string }) => void calls.push(`fail:${key.split(":")[1]}`),
  },
});
mock.module("@/lib/db/repo", {
  namedExports: {
    getUserByDni: async () => user,
    getUserByEmail: async () => user,
    getUser: async () => user,
    membershipsForUser: async () => [{ organizationId: "org_1", organizationName: "C", role: "recepcion", canAdmin: false }],
    patientOrgs: async () => [],
  },
});
mock.module("@/lib/db/mfa-repo", {
  namedExports: {
    getTotpState: async () => totp,
    claimTotpStep: async () => (calls.push("claimStep"), stepClaimable),
    consumeRecoveryCode: async () => (calls.push("consumeRecovery"), recoveryOk),
    enableTotp: async (_u: string, _s: number, hashes: string[]) => (calls.push(`enable:${hashes.length}`), true),
    beginTotpEnrollment: async () => true,
    recoveryCodesLeft: async () => 10,
    replaceRecoveryCodes: async () => {},
  },
});
mock.module("@/lib/notify", { namedExports: { getNotifier: () => ({ send: async () => {} }) } });

let mfa: typeof import("@/lib/auth/mfa");
let pw: typeof import("@/lib/auth/password");
let login: typeof import("@/app/api/auth/login/route");
let enable: typeof import("@/app/api/auth/mfa/enable/route");
let actorMod: typeof import("@/lib/auth/actor");
let session: typeof import("@/lib/auth/session");
before(async () => {
  mfa = await import("@/lib/auth/mfa");
  pw = await import("@/lib/auth/password");
  login = await import("@/app/api/auth/login/route");
  enable = await import("@/app/api/auth/mfa/enable/route");
  actorMod = await import("@/lib/auth/actor");
  session = await import("@/lib/auth/session");
});

const PASSWORD = "caballo violeta cocina nube";
let hash = "";
beforeEach(async () => {
  hash ||= await pw.hashPassword(PASSWORD);
  user = { id: "u1", role: "recepcion", passwordHash: hash, mfaEnabled: true, name: "Ana Paz", email: "ana@x.com" };
  totp = { secret: mfa.generateTotpSecret(), enabled: true, lastStep: null };
  calls.length = 0;
  stepClaimable = true;
  recoveryOk = true;
  delete process.env.MFA_REQUIRED;
});

// ── Primitivas ─────────────────────────────────────────────────────────────

test("TOTP: vectores del RFC 6238 (SHA-1)", () => {
  const secret = mfa.base32Encode(Buffer.from("12345678901234567890"));
  for (const [t, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"]] as const) {
    assert.equal(mfa.totpCode(secret, mfa.stepAt(t * 1000)), code, `t=${t}`);
  }
});

test("TOTP: tolera ±30 s de reloj, no más, y rechaza lo mal formado", () => {
  const secret = mfa.generateTotpSecret();
  const now = 1_700_000_000_000;
  const step = mfa.stepAt(now);
  assert.equal(mfa.verifyTotp(secret, mfa.totpCode(secret, step), now), step);
  assert.equal(mfa.verifyTotp(secret, mfa.totpCode(secret, step - 1), now), step - 1);
  assert.equal(mfa.verifyTotp(secret, mfa.totpCode(secret, step + 1), now), step + 1);
  assert.equal(mfa.verifyTotp(secret, mfa.totpCode(secret, step - 2), now), null);
  assert.equal(mfa.verifyTotp(secret, mfa.totpCode(secret, step + 2), now), null);
  for (const bad of ["", "12345", "1234567", "abcdef", "12 34 5x"]) assert.equal(mfa.verifyTotp(secret, bad, now), null, bad);
  assert.equal(mfa.verifyTotp(secret, mfa.totpCode(secret, step).replace(/(\d{3})(\d{3})/, "$1 $2"), now), step, "con espacio");
});

test("base32 va y vuelve, y el URI lo entienden las apps", () => {
  const s = mfa.generateTotpSecret();
  assert.equal(mfa.base32Encode(mfa.base32Decode(s)), s);
  assert.equal(s.length, 32);
  const uri = mfa.otpauthUri({ secret: s, account: "ana@x.com" });
  assert.match(uri, /^otpauth:\/\/totp\/Clavdia:ana%40x\.com\?secret=[A-Z2-7]{32}&issuer=Clavdia&algorithm=SHA1&digits=6&period=30$/);
});

test("códigos de recuperación: formato, sin repetidos, se comparan sin guiones ni mayúsculas", () => {
  const codes = mfa.generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
  assert.equal(mfa.hashRecoveryCode(codes[0]), mfa.hashRecoveryCode(codes[0].toLowerCase().replace("-", " ")));
  assert.notEqual(mfa.hashRecoveryCode(codes[0]), mfa.hashRecoveryCode(codes[1]));
  assert.ok(mfa.looksLikeRecoveryCode(codes[0]));
  assert.ok(!mfa.looksLikeRecoveryCode("123456"));
});

test("es opcional por defecto; MFA_REQUIRED=on lo exige al equipo y no a los pacientes; off lo apaga", () => {
  assert.ok(!mfa.mfaRequiredFor("medico") && !mfa.mfaRequiredFor("recepcion"), "sin la variable, opcional");
  process.env.MFA_REQUIRED = "on";
  assert.ok(mfa.mfaRequiredFor("medico") && mfa.mfaRequiredFor("recepcion"));
  assert.ok(!mfa.mfaRequiredFor("paciente"));
  process.env.MFA_REQUIRED = "off";
  assert.ok(!mfa.mfaRequiredFor("medico"));
});

// ── Login ──────────────────────────────────────────────────────────────────

const post = async (body: object) => {
  const res = await login.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ identifier: "ana@x.com", password: PASSWORD, ...body }) }));
  return { status: res.status, cookie: res.headers.get("set-cookie"), body: (await res.json()) as Record<string, unknown> };
};

test("login: con segundo factor activo, la contraseña sola no abre sesión", async () => {
  const r = await post({});
  assert.equal(r.status, 200);
  assert.equal(r.body.mfaRequired, true);
  assert.equal(r.cookie, null);
  assert.ok(!calls.includes("clearFailures"), "con solo la contraseña no se reinicia el contador de intentos");
});

test("login: código correcto entra; el mismo código otra vez, no", async () => {
  const code = mfa.totpCode(totp.secret!, mfa.stepAt(Date.now()));
  const ok = await post({ code });
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie?.includes("clinic_session="));
  assert.ok(calls.includes("claimStep") && calls.includes("clearFailures"));

  calls.length = 0;
  stepClaimable = false; // el paso ya fue usado
  const replay = await post({ code });
  assert.equal(replay.status, 401);
  assert.equal(replay.cookie, null);
  assert.ok(calls.includes("fail:id") && calls.includes("fail:ip"));
});

test("login: código malo suma un intento y no entra", async () => {
  const r = await post({ code: "000000" });
  assert.equal(r.status, 401);
  assert.equal(r.body.mfaRequired, true);
  assert.deepEqual(calls.filter((c) => c.startsWith("fail:")), ["fail:id", "fail:ip"]);
  assert.ok(!calls.includes("clearFailures"));
});

test("login: un código de recuperación entra una sola vez", async () => {
  const code = mfa.generateRecoveryCodes(1)[0];
  assert.equal((await post({ code })).status, 200);
  assert.ok(calls.includes("consumeRecovery") && calls.includes("audit:auth.mfa_recovery_used"));
  recoveryOk = false;
  assert.equal((await post({ code })).status, 401);
});

test("login: equipo sin segundo factor → sesión que no abre nada hasta activarlo (web), y no hay token en el móvil", async () => {
  totp = { secret: null, enabled: false, lastStep: null };
  user.mfaEnabled = false;
  const optional = await post({});
  assert.equal(optional.body.mfaSetupRequired, undefined, "sin MFA_REQUIRED entra normal");
  assert.equal(optional.status, 200);
  process.env.MFA_REQUIRED = "on";
  const web = await post({});
  assert.equal(web.body.mfaSetupRequired, true);
  assert.ok(web.cookie?.includes("clinic_session="));
  assert.equal(web.body.actor, undefined);

  // Esa cookie no sirve para nada más:
  const token = decodeURIComponent(web.cookie!.split("clinic_session=")[1].split(";")[0]);
  const claims = session.verifySession(token);
  assert.equal(await actorMod.hydrateActor(claims), null);

  const mobile = await post({ client: "mobile" });
  assert.equal(mobile.status, 403);
  assert.equal(mobile.body.token, undefined);
});

test("una cookie vieja de alguien del equipo sin segundo factor deja de valer; con él, vale", async () => {
  const claims = { userId: "u1", role: "recepcion" as const, activeOrgId: "org_1", iat: Date.now() };
  user.mfaEnabled = false;
  assert.ok(await actorMod.hydrateActor(claims), "opcional: sin MFA_REQUIRED la cookie vale");
  process.env.MFA_REQUIRED = "on";
  assert.equal(await actorMod.hydrateActor(claims), null);
  user.mfaEnabled = true;
  assert.ok(await actorMod.hydrateActor(claims));
  user.mfaEnabled = false;
  process.env.MFA_REQUIRED = "off";
  assert.ok(await actorMod.hydrateActor(claims), "apagado por configuración");
});

test("pacientes: sin cambios", async () => {
  user = { ...user, role: "paciente", patientId: "pat_1", mfaEnabled: false };
  const r = await post({});
  assert.equal(r.status, 200);
  assert.equal(r.body.mfaRequired, undefined);
});

// ── Activación ─────────────────────────────────────────────────────────────

const activate = async (body: object, { cookie = true } = {}) => {
  const token = session.signSession({ userId: "u1", role: "recepcion", activeOrgId: "org_1" });
  const headers: Record<string, string> = cookie ? { cookie: `clinic_session=${encodeURIComponent(token)}` } : {};
  const res = await enable.POST(new Request("http://x", { method: "POST", headers, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as { recoveryCodes?: string[] } };
};

test("activar: pide sesión, rechaza código malo y, con el bueno, entrega 10 códigos de recuperación", async () => {
  user.mfaEnabled = false;
  totp = { secret: mfa.generateTotpSecret(), enabled: false, lastStep: null };
  assert.equal((await activate({ code: "123456" }, { cookie: false })).status, 401);
  assert.equal((await activate({ code: "000000" })).status, 400);
  assert.ok(calls.includes("fail:enable"));

  const ok = await activate({ code: mfa.totpCode(totp.secret!, mfa.stepAt(Date.now())) });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.recoveryCodes?.length, 10);
  assert.ok(calls.includes("enable:10"), "se guardan 10 hashes");
});

test("activar: un paciente no puede, y si ya está activo avisa", async () => {
  user = { ...user, role: "paciente" };
  assert.equal((await activate({ code: "123456" })).status, 403);
  user = { ...user, role: "recepcion" };
  totp = { ...totp, enabled: true };
  assert.equal((await activate({ code: "123456" })).status, 409);
});
