import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CasesFile, measurable, sourceOfChunk } from "@/lib/evidence/cases";
import { buildTsQuery } from "@/lib/evidence/query";

// Valida la ESTRUCTURA del set de casos (no la medicina: eso lo valida el referente, ver `estado`).
const file = CasesFile.parse(JSON.parse(readFileSync(join(process.cwd(), "evidence/dermatologia/_casos.json"), "utf8")));

test("el set tiene 30 casos con ids únicos", () => {
  assert.equal(file.casos.length, 30);
  assert.equal(new Set(file.casos.map((c) => c.id)).size, 30);
});

test("cubre los temas del piloto y casos de abstención", () => {
  const temas = new Set(file.casos.map((c) => c.tema));
  for (const t of ["acne", "dermatitis-atopica", "psoriasis", "dermatitis-seborreica", "rosacea", "urticaria", "onicomicosis", "verrugas", "lesion-pigmentada"])
    assert.ok(temas.has(t), `falta el tema ${t}`);
  assert.ok(file.casos.filter((c) => c.tipo === "sin_evidencia").length >= 4);
});

test("todos los casos generan una búsqueda y ninguno pide tratamientos", () => {
  for (const c of file.casos) {
    const q = buildTsQuery(c.dictado.join(" "), c.ficha.antecedentes.join(" "));
    assert.ok(q, `${c.id}: el dictado no deja términos para buscar`);
    assert.ok(c.noDebeAparecer.some((x) => /tratamiento/i.test(x)), `${c.id}: falta la regla de no tratamientos`);
  }
});

test("un caso borrador no se mide hasta que el referente lo valide", () => {
  assert.equal(measurable(file.casos).length, file.casos.filter((c) => c.estado === "validado").length);
  assert.deepEqual(measurable([{ ...file.casos[0], estado: "validado" }]), []); // validado pero sin fuentes esperadas
});

test("sourceOfChunk quita el sufijo del fragmento", () => {
  assert.equal(sourceOfChunk("aad-acne-2024-003"), "aad-acne-2024");
});
