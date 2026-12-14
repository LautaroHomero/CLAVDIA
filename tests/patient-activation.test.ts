/*
 * Paciente importado (ficha sin cuenta) que pide su PIN con el DNI: la cuenta se crea en el momento
 * y el código sale SOLO a los datos de contacto de la ficha. Respuesta idéntica exista o no.
 */
import { before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

interface Fake { id: string; fullName: string; dni: string; email: string; phone: string }
let patients: Fake[] = [];
let users: { id: string; name: string; email: string; dni: string; phone: string; role: string; patientId?: string }[] = [];
let emailsInUse = new Set<string>();
const sent: { channel: string; to: string }[] = [];

const byDni = (d: string) => patients.find((p) => p.dni === d.replace(/\D/g, ""));
mock.module("@/lib/db/repo", {
  namedExports: {
    activePinResetCode: async () => undefined,
    createPinResetCode: async () => {},
    findLogin: async ({ dni }: { dni?: string }) => users.find((u) => dni && u.dni === dni.replace(/\D/g, "")),
    getOrganization: async () => undefined,
    getPatient: async (id: string) => patients.find((p) => p.id === id),
    membershipsForUser: async () => [],
    patientOrgs: async () => [],
    createPatient: async () => ({}),
    ensurePatientLogin: async (a: { patientId: string; name: string; email: string; dni: string; phone: string }) => {
      const u = { id: `u${users.length + 1}`, name: a.name, email: a.email, dni: a.dni, phone: a.phone, role: "paciente", patientId: a.patientId };
      users.push(u);
      return u;
    },
    getPatientByDni: async (d: string) => byDni(d),
    joinPatientOrg: async () => {},
    patientInOrg: async () => false,
    userEmailTaken: async (e: string) => emailsInUse.has(e),
  },
});
mock.module("@/lib/auth/throttle", {
  namedExports: { clientIp: () => "1.1.1.1", lockedForSeconds: async () => 0, recordFailure: async () => {} },
});
mock.module("@/lib/notify", {
  namedExports: {
    getNotifier: () => ({ send: async (m: { channel: string; to: string }) => void sent.push({ channel: m.channel, to: m.to }) }),
    toE164: () => undefined,
    whatsappCredentialsSet: () => false,
  },
});

let route: typeof import("@/app/api/auth/pin-reset/request/route");
before(async () => {
  route = await import("@/app/api/auth/pin-reset/request/route");
});
beforeEach(() => {
  patients = [];
  users = [];
  emailsInUse = new Set();
  sent.length = 0;
});

const ask = async (body: object) => {
  const res = await route.POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
  return JSON.stringify(await res.json());
};
const ficha = (o: Partial<Fake> = {}): Fake => ({ id: "pat_1", fullName: "Ana Gomez", dni: "30111222", email: "ana@mail.com", phone: "54911 5555 1111", ...o });

test("ficha importada: se crea la cuenta y el código va al email de la ficha", async () => {
  patients = [ficha()];
  await ask({ dni: "30.111.222" });
  assert.equal(users.length, 1);
  assert.equal(users[0].email, "ana@mail.com");
  assert.deepEqual(sent, [{ channel: "email", to: "ana@mail.com" }]);
});

test("email compartido con la familia: la cuenta nace sin email y el código sale igual al de la ficha", async () => {
  patients = [ficha()];
  emailsInUse = new Set(["ana@mail.com"]);
  await ask({ dni: "30111222" });
  assert.equal(users[0].email, "");
  assert.deepEqual(sent, [{ channel: "email", to: "ana@mail.com" }]);
});

test("sin email en la ficha pero con teléfono: el código va por SMS", async () => {
  patients = [ficha({ email: "" })];
  await ask({ dni: "30111222" });
  assert.deepEqual(sent, [{ channel: "sms", to: "54911 5555 1111" }]);
});

test("sin ningún contacto no se crea cuenta ni se manda nada, y la respuesta es la misma", async () => {
  patients = [ficha({ email: "", phone: "" })];
  const sinContacto = await ask({ dni: "30111222" });
  const inexistente = await ask({ dni: "99999999" });
  const conContacto = (patients = [ficha()], await ask({ dni: "30111222" }));
  assert.equal(sinContacto, inexistente);
  assert.equal(sinContacto, conContacto, "no se puede saber si el DNI existe");
  assert.equal(users.length, 1, "solo la del caso con contacto");
});

test("quien pide no elige adónde va el código: un email ajeno en el pedido no cuenta", async () => {
  patients = [ficha()];
  await ask({ dni: "30111222", email: "atacante@mail.com" });
  assert.equal(users.length, 0);
  assert.equal(sent.length, 0);
});
