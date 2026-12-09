/* Ficha del paciente: quién ve los estudios (dato clínico) y que el PDF sea un archivo válido. */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Actor } from "@/lib/domain/types";

let actor: Actor | null = null;
const queries: string[][] = [];

mock.module("@/lib/auth/actor", { namedExports: { actorFromRequest: async () => actor } });
mock.module("@/lib/audit", { namedExports: { audit: async () => {} } });
mock.module("@/lib/db/repo", { namedExports: { patientInOrg: async (id: string, org: string) => id === "pat_1" && org === "org_1" } });
mock.module("@/lib/db/records-repo", {
  namedExports: { listStudyOrders: async (...args: string[]) => (queries.push(args), []) },
});

let route: typeof import("@/app/api/patients/[id]/studies/route");
let pdf: typeof import("@/lib/pdf");
before(async () => {
  route = await import("@/app/api/patients/[id]/studies/route");
  pdf = await import("@/lib/pdf");
});

const get = async (a: Actor | null, patientId = "pat_1") => {
  actor = a;
  return (await route.GET(new Request("http://x"), { params: Promise.resolve({ id: patientId }) })).status;
};
const medico = (org: string) => ({ role: "medico", activeOrg: { id: org, providerId: "prov_a" } }) as Actor;

test("estudios: solo médicos del consultorio del paciente, y solo lo que pidieron", async () => {
  assert.equal(await get(null), 401);
  assert.equal(await get({ role: "paciente", patientId: "pat_1" } as Actor), 403);
  assert.equal(await get({ role: "recepcion", activeOrg: { id: "org_1" } } as Actor), 403);
  assert.equal(await get(medico("org_2")), 403);
  assert.equal(await get(medico("org_1"), "pat_2"), 403);
  assert.deepEqual(queries, []);
  assert.equal(await get(medico("org_1")), 200);
  assert.deepEqual(queries, [["pat_1", "org_1", "prov_a"]]);
});

test("pdf: estructura válida, acentos y varias páginas", () => {
  const long = Array.from({ length: 120 }, (_, i) => ({ text: `Línea ${i} (con paréntesis) — ñandú` }));
  const bytes = pdf.textPdf(long);
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.ok(text.endsWith("%%EOF\n"));
  assert.ok(Number(text.match(/\/Count (\d+)/)![1]) > 1);
  assert.ok(text.includes("L\\355nea 0 \\(con par\\351ntesis\\) \\227 \\361and\\372"));
  // La tabla xref apunta al comienzo de cada objeto.
  const xref = Number(text.match(/startxref\n(\d+)/)![1]);
  assert.ok(text.slice(xref).startsWith("xref"));
  [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => assert.ok(text.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)));
});
