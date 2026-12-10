import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTsQuery, distinctiveTerms } from "@/lib/evidence/query";
import { evidenceForPrompt, loadSpecialtyPack, resolveCitations, specialtyKey } from "@/lib/evidence";
import type { EvidenceChunk } from "@/lib/evidence";

const chunk = (id: string, over: Partial<EvidenceChunk> = {}): EvidenceChunk => ({
  chunkId: id,
  topic: "Tema",
  recommendation: "Recomendación de prueba.",
  source: "Fuente de prueba",
  publisher: "AAD",
  year: "2024",
  grade: "A",
  locator: "sec. 2",
  url: "https://example.org",
  stale: false,
  ...over,
});

test("specialtyKey normaliza tildes y espacios", () => {
  assert.equal(specialtyKey("Dermatología"), "dermatologia");
  assert.equal(specialtyKey("Medicina del Deporte"), "medicina-del-deporte");
});

test("buildTsQuery: términos distintivos, sin vacías ni números, sin sintaxis de tsquery", () => {
  const q = buildTsQuery("Tengo acné en la cara hace tres meses, el acné me brota más; ya hace 3 meses", "Alergias: penicilina");
  assert.ok(q);
  const terms = q!.split(" | ");
  assert.ok(terms.includes("acne"));
  assert.ok(terms.includes("penicilina"));
  assert.ok(!terms.includes("tengo") && !terms.includes("3"));
  assert.match(q!, /^[a-z0-9ñ]+( \| [a-z0-9ñ]+)*$/);
});

test("buildTsQuery: caracteres de tsquery no pasan", () => {
  const q = buildTsQuery("psoriasis'; DROP TABLE x; -- & | ! ( ) :*");
  assert.match(q!, /^[a-z0-9ñ]+( \| [a-z0-9ñ]+)*$/);
});

test("buildTsQuery: sin términos útiles no busca", () => {
  assert.equal(buildTsQuery("sí no ok 12", "  "), null);
  assert.deepEqual(distinctiveTerms(""), []);
});

test("resolveCitations descarta ids inventados y duplicados, y devuelve citas completas", () => {
  const got = [chunk("a-001"), chunk("a-002", { stale: true })];
  const out = resolveCitations(["a-001", "inventado-9", "a-001", " a-002 "], got);
  assert.deepEqual(out.map((c) => c.chunkId), ["a-001", "a-002"]);
  assert.equal(out[1].stale, true);
  assert.equal(out[0].publisher, "AAD");
  assert.ok(!("recommendation" in out[0])); // la cita no arrastra el texto del fragmento
});

test("resolveCitations sin nada recuperado no cita nada", () => {
  assert.deepEqual(resolveCitations(["a-001"], []), []);
  assert.deepEqual(resolveCitations([], [chunk("a-001")]), []);
});

test("evidenceForPrompt marca la revisión vencida y avisa si no hay evidencia", () => {
  assert.match(evidenceForPrompt([]), /No hay evidencia/);
  const txt = evidenceForPrompt([chunk("a-001", { stale: true })]);
  assert.match(txt, /^\[a-001\]/);
  assert.match(txt, /REVISIÓN VENCIDA/);
  assert.match(txt, /nivel A/);
});

test("solo dermatología tiene pack, y el pack prohíbe tratamientos y citar de memoria", () => {
  assert.equal(loadSpecialtyPack("Cardiología"), null);
  const pack = loadSpecialtyPack("Dermatología");
  assert.ok(pack);
  assert.match(pack!, /Solo citás lo que está en la lista/);
  assert.match(pack!, /tratamientos, fármacos, dosis/);
});
