/*
 * Obras sociales: reconocer la cobertura escrita, decidir si el consultorio la atiende (con qué
 * profesional) y quién puede cambiar la lista. Sin base: los repos van mockeados.
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { checkCoverage, coverageLabel, isParticular, matchInsurer, type AcceptedInsurer } from "@/lib/domain/insurance-match";

const catalog = [
  { id: "ins_osde", name: "OSDE", aliases: [], organizationId: null },
  { id: "ins_osdepym", name: "OSDEPYM", aliases: [], organizationId: null },
  { id: "ins_swiss", name: "Swiss Medical", aliases: ["swiss", "smg"], organizationId: null },
  { id: "ins_medife", name: "Medifé", aliases: [], organizationId: null },
  { id: "ins_italiano", name: "Plan de Salud Hospital Italiano", aliases: ["hospital italiano", "italiano"], organizationId: null },
];

test("reconoce la obra social y separa el plan, sin mayúsculas ni tildes", () => {
  assert.deepEqual(
    (({ insurer, plan }) => ({ id: insurer.id, plan }))(matchInsurer("osde 310", catalog)!),
    { id: "ins_osde", plan: "310" },
  );
  const m = matchInsurer("  Medife   Plata ", catalog)!;
  assert.equal(m.insurer.id, "ins_medife");
  assert.equal(m.plan, "Plata");
  assert.equal(matchInsurer("SWISS SMG20", catalog)!.insurer.id, "ins_swiss");
});

test("un nombre que empieza igual no se confunde: OSDEPYM no es OSDE", () => {
  assert.equal(matchInsurer("OSDEPYM", catalog)!.insurer.id, "ins_osdepym");
  assert.equal(matchInsurer("OSDEX", catalog), null);
});

test("gana la coincidencia más larga", () => {
  const m = matchInsurer("Hospital Italiano Plan Joven", catalog)!;
  assert.equal(m.insurer.id, "ins_italiano");
  assert.equal(m.plan, "Plan Joven");
});

test("particular y texto desconocido no son una obra social", () => {
  assert.ok(isParticular("Particular"));
  assert.ok(isParticular("sin cobertura"));
  assert.equal(matchInsurer("Particular", catalog), null);
  assert.equal(matchInsurer("Obra social rara", catalog), null);
  assert.equal(coverageLabel("OSDE", " 310 "), "OSDE 310");
  assert.equal(coverageLabel("PAMI", ""), "PAMI");
});

const accepted: AcceptedInsurer[] = [
  { id: "ins_osde", name: "OSDE", aliases: [], providerIds: [], copay: 3000, notes: "Pedir credencial" },
  { id: "ins_swiss", name: "Swiss Medical", aliases: ["swiss"], providerIds: ["prov_a"], copay: null, notes: "" },
  { id: "ins_local", name: "Mutual del Pueblo", aliases: [], organizationId: "org_1", providerIds: [], copay: null, notes: "" },
];

test("el consultorio que no cargó ninguna no opina", () => {
  assert.equal(checkCoverage([], "prov_a", { insurerId: "ins_osde", coverage: "OSDE 310" }).status, "unknown");
});

test("sin cobertura es particular, cargue o no la lista el consultorio", () => {
  assert.equal(checkCoverage(accepted, "prov_a", { insurerId: null, coverage: "Particular" }).status, "particular");
  assert.equal(checkCoverage([], "prov_a", { insurerId: null, coverage: "" }).status, "particular");
});

test("la atiende: con copago y nota para recepción", () => {
  const c = checkCoverage(accepted, "prov_b", { insurerId: "ins_osde", coverage: "OSDE 310" });
  assert.deepEqual(c, { status: "accepted", coverage: "OSDE 310", insurerName: "OSDE", copay: 3000, notes: "Pedir credencial" });
});

test("la atiende el consultorio pero no ese profesional", () => {
  assert.equal(checkCoverage(accepted, "prov_b", { insurerId: "ins_swiss", coverage: "Swiss Medical" }).status, "other_provider");
  assert.equal(checkCoverage(accepted, "prov_a", { insurerId: "ins_swiss", coverage: "Swiss Medical" }).status, "accepted");
});

test("no la atiende: sería particular", () => {
  assert.equal(checkCoverage(accepted, "prov_a", { insurerId: "ins_ioma", coverage: "IOMA" }).status, "not_accepted");
});

test("una obra social propia del consultorio se reconoce por el texto de la ficha", () => {
  assert.equal(checkCoverage(accepted, "prov_a", { insurerId: null, coverage: "Mutual del pueblo" }).status, "accepted");
  assert.equal(checkCoverage(accepted, "prov_a", { insurerId: null, coverage: "Otra mutual" }).status, "not_accepted");
});

// ---------------------------------------------------------------------------
// Quién puede cambiar la lista (servidor)
// ---------------------------------------------------------------------------

const upserts: unknown[] = [];
const created: unknown[] = [];
let canEdit = true;
mock.module("@/lib/db/insurance-repo", {
  namedExports: {
    coverageUsage: async () => [],
    createOrgInsurer: async (orgId: string, name: string, kind: string) => {
      created.push({ orgId, name, kind });
      return { id: "ins_new", name, kind, aliases: [], organizationId: orgId };
    },
    deleteOrgInsurer: async () => true,
    getInsurer: async (id: string) =>
      id === "ins_otra_org"
        ? { id, name: "Ajena", kind: "obra_social", aliases: [], organizationId: "org_2" }
        : catalog.find((c) => c.id === id) && { ...catalog.find((c) => c.id === id), kind: "prepaga" },
    listInsurers: async () => catalog.map((c) => ({ ...c, kind: "prepaga" })),
    listOrgInsurers: async () => [],
    upsertOrgInsurer: async (orgId: string, v: unknown) => void upserts.push({ orgId, v }),
  },
});
mock.module("@/lib/db/repo", {
  namedExports: {
    getPatient: async () => undefined,
    listProviders: async () => [{ id: "prov_a", name: "Dra. A" }],
    patientInOrg: async () => true,
  },
});
mock.module("@/lib/domain/billing", { namedExports: { canEditCatalog: async () => canEdit } });

let m: typeof import("@/lib/domain/insurance");
before(async () => {
  m = await import("@/lib/domain/insurance");
});

const staff = {
  userId: "u1",
  name: "Recepción",
  role: "recepcion" as const,
  activeOrg: { id: "org_1", name: "Consultorio", role: "recepcion" as const, canAdmin: false },
  orgs: [],
} as unknown as import("@/lib/domain/types").Actor;
const paciente = { userId: "u2", name: "Paciente", role: "paciente" as const, patientId: "pat_1", orgs: [] } as unknown as import("@/lib/domain/types").Actor;

test("un paciente no puede tocar la lista del consultorio", async () => {
  const r = await m.saveOrgInsurer(paciente, { name: "OSDE" });
  assert.equal(r.ok, false);
});

test("sin permiso de precios no se cambia la lista", async () => {
  canEdit = false;
  const r = await m.saveOrgInsurer(staff, { name: "OSDE" });
  canEdit = true;
  assert.ok(!r.ok && r.status === 403);
});

test("escribir el nombre usa la del catálogo en vez de duplicarla", async () => {
  upserts.length = 0;
  created.length = 0;
  const r = await m.saveOrgInsurer(staff, { name: "swiss" });
  assert.ok(r.ok);
  assert.equal(r.insurerId, "ins_swiss");
  assert.equal(created.length, 0);
});

test("una que no está en el catálogo se agrega solo para el consultorio", async () => {
  created.length = 0;
  const r = await m.saveOrgInsurer(staff, { name: "Mutual del Pueblo", copay: 1500 });
  assert.ok(r.ok && r.created);
  assert.deepEqual(created[0], { orgId: "org_1", name: "Mutual del Pueblo", kind: "obra_social" });
});

test("no se puede usar la obra social propia de otro consultorio ni un profesional ajeno", async () => {
  const a = await m.saveOrgInsurer(staff, { insurerId: "ins_otra_org" });
  assert.ok(!a.ok && a.status === 404);
  const b = await m.saveOrgInsurer(staff, { insurerId: "ins_osde", providerIds: ["prov_x"] });
  assert.equal(b.ok, false);
});

test("el copago tiene que ser un importe entero", async () => {
  const r = await m.saveOrgInsurer(staff, { insurerId: "ins_osde", copay: 12.5 });
  assert.equal(r.ok, false);
});
