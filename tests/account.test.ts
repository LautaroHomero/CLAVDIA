/* Mi perfil, datos del consultorio y cierre de caja: quién puede cambiar qué. */
import { before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Actor } from "@/lib/domain/types";

const calls: string[] = [];
const user = { id: "u1", name: "Ana Paz", email: "ana@x.com", phone: "1155550000", dni: "30111222", passwordHash: "h" };
const other = { ...user, id: "u2", email: "otro@x.com" };
const track = (name: string) => async () => void calls.push(name);

mock.module("@/lib/db/repo", {
  namedExports: {
    addMembership: track("addMembership"),
    createOrganization: async () => ({ id: "org_new" }),
    createProfessional: async () => ({ userId: "u1" }),
    discardNewOrganization: track("discard"),
    getOrganization: async () => undefined,
    getUser: async () => user,
    getUserByEmail: async (e: string) => [user, other].find((u) => u.email === e),
    listProviders: async () => [],
    organizationNameTaken: async () => false,
    setOrgAdmin: track("setOrgAdmin"),
    updateOrganization: track("updateOrganization"),
    updateStaffProfile: track("updateStaffProfile"),
    buildDayReport: async () => ({ providers: [] }),
    saveDailyReport: track("saveDailyReport"),
  },
});
mock.module("@/lib/auth/password", {
  namedExports: { PASSWORD_MAX: 128, verifyPassword: async (pw: string) => pw === "una clave de prueba larga" },
});
mock.module("@/lib/auth/throttle", {
  namedExports: {
    clearFailures: track("clearFailures"),
    lockedForSeconds: async () => 0,
    lockMessage: () => "bloqueado",
    recordFailure: track("recordFailure"),
  },
});

let account: typeof import("@/lib/domain/account");
let closeDay: typeof import("@/lib/domain/close-day").closeDay;
before(async () => {
  account = await import("@/lib/domain/account");
  ({ closeDay } = await import("@/lib/domain/close-day"));
});
beforeEach(() => void (calls.length = 0));

const actor = (role: Actor["role"], canAdmin = false) =>
  ({ userId: "u1", name: "Ana Paz", role, activeOrg: role === "paciente" ? undefined : { id: "org_1", canAdmin } }) as unknown as Actor;
const same = { name: "Ana Paz", email: "ana@x.com", phone: "1155550000" };

test("solo quien administra cambia los datos del consultorio", async () => {
  assert.equal((await account.updateOrgProfile(actor("recepcion"), { name: "X" })).ok, false);
  assert.equal((await account.updateOrgProfile(actor("paciente"), { name: "X" })).ok, false);
  assert.deepEqual(calls, []);
  assert.equal((await account.updateOrgProfile(actor("recepcion", true), { name: "X" })).ok, true);
  assert.deepEqual(calls, ["updateOrganization"]);
});

test("cambiar el nombre no pide contraseña; cambiar email o teléfono, sí", async () => {
  assert.equal((await account.updateOwnProfile(actor("recepcion"), { ...same, name: "Ana P." })).ok, true);
  for (const change of [{ email: "nuevo@x.com" }, { phone: "1166660000" }]) {
    calls.length = 0;
    assert.equal((await account.updateOwnProfile(actor("recepcion"), { ...same, ...change })).ok, false);
    assert.equal((await account.updateOwnProfile(actor("recepcion"), { ...same, ...change, password: "otra equivocada" })).ok, false);
    assert.deepEqual(calls, ["recordFailure"]);
    assert.equal((await account.updateOwnProfile(actor("recepcion"), { ...same, ...change, password: "una clave de prueba larga" })).ok, true);
  }
});

test("no se puede tomar el email de otra cuenta", async () => {
  const r = await account.updateOwnProfile(actor("recepcion"), { ...same, email: "otro@x.com", password: "una clave de prueba larga" });
  assert.equal(r.ok, false);
  assert.ok(!calls.includes("updateStaffProfile"));
});

test("un paciente no crea consultorios; el equipo queda como admin del nuevo", async () => {
  assert.equal((await account.createOwnOrganization(actor("paciente"), { name: "N" })).ok, false);
  assert.equal((await account.createOwnOrganization(actor("recepcion"), { name: "N" })).ok, true);
  assert.deepEqual(calls, ["addMembership", "setOrgAdmin"]);
});

test("la caja la cierra solo recepción", async () => {
  assert.equal((await closeDay(actor("medico", true))).ok, false);
  assert.deepEqual(calls, []);
  assert.equal((await closeDay(actor("recepcion"))).ok, true);
  assert.deepEqual(calls, ["saveDailyReport"]);
});
