/*
 * Importación de pacientes desde CSV (consultorioMovil): parseo del export real (BOM, CRLF,
 * cola desalineada), limpieza, reglas de identidad por DNI y autorización del endpoint.
 * Los datos de abajo son inventados; nunca pegar acá un export de verdad.
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Actor } from "@/lib/domain/types";

let actor: Actor | null = null;
const existing = new Map<string, { id: string; fullName: string; inOrg: boolean }>();
let applied: { create: { dni: string; email: string }[]; link: string[] } | null = null;

mock.module("@/lib/auth/actor", { namedExports: { actorFromRequest: async () => actor } });
mock.module("@/lib/audit", { namedExports: { audit: async () => {} } });
let busy = false;
class ImportBusyError extends Error {}
mock.module("@/lib/db/import-repo", {
  namedExports: {
    ImportBusyError,
    lookupPatientsByDni: async (dnis: string[]) => new Map(dnis.filter((d) => existing.has(d)).map((d) => [d, existing.get(d)!])),
    applyPatientImport: async (a: NonNullable<typeof applied>) => {
      if (busy) throw new ImportBusyError();
      applied = a;
      return { batchId: "imp_1", created: a.create.length, linked: a.link.length };
    },
    listImportBatches: async () => [],
    undoPatientImport: async () => null,
  },
});

let csv: typeof import("@/lib/import/patients-csv");
let dom: typeof import("@/lib/domain/patient-import");
let route: typeof import("@/app/api/imports/patients/route");
before(async () => {
  csv = await import("@/lib/import/patients-csv");
  dom = await import("@/lib/domain/patient-import");
  route = await import("@/app/api/imports/patients/route");
});

const HEADER =
  "Apellido,Nombres,Fecha de nacimiento,Tipo de documento,Número de documento,Financiador / Seguro,Nro. Afiliado,Email,Celular / Otro,Teléfono de casa,Género,Dirección,Número,Departamento,Piso,Localidad,Código Postal,País,Provincia";
// 19 columnas (con Provincia) y 18 (sin Provincia): así viene mezclado el export real.
const SAMPLE = [
  HEADER,
  "GOMEZ,ANA MARIA,09-03-1985,DNI,30.111.222,,OSMECON,flia@mail.com,54911 5555 1111, ,Mujer,Calle 1,,,,La Plata,,Argentina,Buenos Aires",
  "Gomez,Luis,15-07-2010,DNI,50111222,,OSMECON,flia@mail.com,54911 5555 1111, ,Hombre,Calle 1,,,,La Plata,,Argentina",
  "Perez,Juan,,DNI,,,,,54911 5555 2222, ,Hombre,,,,,,,Argentina",
  "Ddd,Dddddd,09-09-2023,DNI,11111111,,,,54911 333333333, ,Mujer,,,,,,,Argentina",
  "Diaz,Rosa,31-02-1990,DNI,28111333,,,no-es-email,123, ,Mujer,,,,,,,Argentina",
  "Gomez,Ana,01-01-1990,DNI,30111222,,,,54911 5555 9999, ,Mujer,,,,,,,Argentina",
  "Smith,John,01-01-1980,PASAPORTE,AB123456,,,,54911 5555 3333, ,Hombre,,,,,,,Argentina",
  "Lopez,Marta,02-02-1970,DNI,20333444,Particular / Privado,,,,,Mujer,,,,,,,Argentina",
].join("\r\n");

test("CSV: BOM, CRLF, comillas y separador ;", () => {
  const rows = csv.parseCsv('﻿a;b\r\n"x;1";"di ""hola"""\r\n');
  assert.deepEqual(rows, [["a", "b"], ["x;1", 'di "hola"']]);
});

test("fecha: solo fechas reales, en formato ISO", () => {
  assert.equal(csv.normalizeBirthDate("09-03-1985"), "1985-03-09");
  assert.equal(csv.normalizeBirthDate("31-02-1990"), "");
  assert.equal(csv.normalizeBirthDate("01-01-2999"), "");
  assert.equal(csv.normalizeBirthDate(""), "");
});

test("cobertura: la obra social que consultorioMovil deja en 'Nro. Afiliado'", () => {
  assert.equal(csv.buildCoverage("", "OSMECON"), "OSMECON");
  assert.equal(csv.buildCoverage("OSDE", "310 123"), "OSDE 310 123");
  assert.equal(csv.buildCoverage("Particular / Privado", ""), "Particular");
  assert.equal(csv.buildCoverage("", ""), "Particular");
});

test("lee el export mezclado: importa por DNI y aparta lo que no se puede", () => {
  const p = csv.parsePatientsCsv(SAMPLE);
  assert.equal(p.total, 8);
  assert.deepEqual(p.rows.map((r) => r.dni), ["30111222", "50111222", "28111333", "20333444"]);
  const ana = p.rows[0];
  assert.equal(ana.fullName, "Ana Maria Gomez");
  assert.equal(ana.dateOfBirth, "1985-03-09");
  assert.equal(ana.coverage, "OSMECON");
  const rosa = p.rows[2];
  assert.equal(rosa.dateOfBirth, "");
  assert.equal(rosa.email, "", "email inválido no se guarda");
  assert.equal(rosa.phone, "", "teléfono de 3 dígitos no sirve");
  assert.deepEqual(
    Object.fromEntries(p.skipped.map((s) => [s.fullName, s.reason])),
    {
      "Juan Perez": "sin_dni",
      "Dddddd Ddd": "fila_de_prueba",
      "Ana Gomez": "dni_repetido",
      "John Smith": "dni_invalido",
    },
  );
  assert.equal(p.sharedEmails, 1, "la familia comparte email");
});

test("avisa si el archivo no es un listado de pacientes", async () => {
  existing.clear();
  const r = await dom.previewPatientImport("Producto,Precio\nA,1\n", "org_1");
  assert.equal(r.ok, false);
});

test("misma persona: nombre y apellido en cualquier orden, sin tildes", () => {
  assert.ok(dom.sameNameLoosely("Ana María Gómez", "GOMEZ ANA"));
  assert.ok(!dom.sameNameLoosely("Ana Gomez", "Carlos Ruiz"));
  assert.ok(!dom.sameNameLoosely("Ana Gomez", ""));
});

test("ficha existente: solo se vincula si el nombre coincide, y nunca se le cambia el contacto", async () => {
  existing.clear();
  existing.set("30111222", { id: "pat_ana", fullName: "Ana Gomez", inOrg: false }); // coincide → se suma
  existing.set("50111222", { id: "pat_x", fullName: "Otra Persona", inOrg: false }); // otro nombre → no
  existing.set("28111333", { id: "pat_rosa", fullName: "Rosa Diaz", inOrg: true }); // ya es de este consultorio
  const plan = await dom.planPatientImport(SAMPLE, "org_1");
  assert.deepEqual(plan.link.map((l) => l.patientId), ["pat_ana"]);
  assert.deepEqual(plan.alreadyHere.map((r) => r.dni), ["28111333"]);
  assert.deepEqual(plan.create.map((r) => r.dni), ["20333444"]);
  assert.ok(plan.skipped.some((s) => s.reason === "dni_otro_nombre" && s.dni === "50111222"));

  const prev = await dom.previewPatientImport(SAMPLE, "org_1");
  assert.ok(prev.ok);
  if (prev.ok) {
    assert.equal(prev.willAdd, 2);
    assert.equal(prev.alreadyHere, 1);
    // La vista previa no distingue "nuevo" de "existe en otro consultorio".
    assert.ok(!JSON.stringify(prev).includes("pat_"));
  }
});

const post = async (a: Actor | null, body: object) => {
  actor = a;
  const res = await route.POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const staff = (canAdmin: boolean) =>
  ({ userId: "u1", name: "Admin", role: "recepcion", orgs: [], activeOrg: { id: "org_1", name: "C", role: "recepcion", canAdmin } }) as Actor;

test("endpoint: solo administración; sin sesión o paciente, no", async () => {
  assert.equal((await post(null, { csv: SAMPLE })).status, 401);
  assert.equal((await post({ role: "paciente", orgs: [] } as unknown as Actor, { csv: SAMPLE })).status, 401);
  assert.equal((await post(staff(false), { csv: SAMPLE })).status, 403);
  assert.equal((await post(staff(true), { csv: "" })).status, 400);
});

test("endpoint apply: recalcula en el servidor y crea fichas sin login", async () => {
  existing.clear();
  applied = null;
  const r = await post(staff(true), { csv: SAMPLE, filename: "ListadoPacientes.csv", mode: "apply" });
  assert.equal(r.status, 200);
  assert.equal(r.body.added, 4);
  assert.deepEqual(applied!.create.map((c) => c.dni), ["30111222", "50111222", "28111333", "20333444"]);
  assert.equal(applied!.link.length, 0);
});

test("endpoint: cada problema llega con su código para mostrar la pantalla que corresponde", async () => {
  existing.clear();
  const vacio = await post(staff(true), { csv: HEADER, mode: "preview" });
  assert.equal(vacio.status, 400);
  assert.equal(vacio.body.code, "vacio");
  const sinColumnas = await post(staff(true), { csv: "a,b,c\n1,2,3", mode: "preview" });
  assert.equal(sinColumnas.body.code, "columnas");
  const enBlanco = await post(staff(true), { csv: "   ", mode: "preview" });
  assert.equal(enBlanco.body.code, "vacio");
  const grande = await post(staff(true), { csv: "x".repeat(8 * 1024 * 1024 + 1), mode: "preview" });
  assert.equal(grande.status, 413);
});

test("apply: una sola importación a la vez por consultorio, y las filas omitidas vuelven para descargar", async () => {
  existing.clear();
  busy = true;
  const r = await post(staff(true), { csv: SAMPLE, filename: "a.csv", mode: "apply" });
  busy = false;
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "en_curso");

  const ok = await post(staff(true), { csv: SAMPLE, filename: "a.csv", mode: "apply" });
  assert.equal(ok.status, 200);
  const rows = ok.body.skippedRows as { line: number; name: string; dni: string; label: string }[];
  assert.equal(rows.length, ok.body.skipped);
  assert.ok(rows.length > 0 && rows.every((x) => x.line > 0 && x.label.length > 0));
});

test("apply: si todos ya están en el consultorio, no hay nada para importar", async () => {
  for (const dni of ["30111222", "50111222", "28111333", "20333444"]) existing.set(dni, { id: `p_${dni}`, fullName: "X", inOrg: true });
  const r = await post(staff(true), { csv: SAMPLE, filename: "a.csv", mode: "apply" });
  existing.clear();
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "nada_nuevo");
});
