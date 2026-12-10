/* Medidas en mm y evaluación del médico: el cálculo y la validación viven en el servidor. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { measureMm, parseAssessment, parseMeasurement } from "@/lib/domain/measure";

const seg = (x1: number, y1: number, x2: number, y2: number) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });

test("la regla de 10 mm ocupa 0,1 del ancho: algo de 0,25 mide 25 mm", () => {
  const mm = measureMm({ ref: { ...seg(0.1, 0.5, 0.2, 0.5), mm: 10 }, target: seg(0.3, 0.2, 0.55, 0.2) }, 1600, 1200);
  assert.ok(Math.abs(mm - 25) < 1e-9);
});

test("las proporciones de la foto cuentan: la misma marca en vertical mide distinto", () => {
  // Regla horizontal 0,1 de 1600 px = 160 px = 10 mm. Segmento vertical 0,1 de 1200 px = 120 px = 7,5 mm.
  const mm = measureMm({ ref: { ...seg(0.1, 0.5, 0.2, 0.5), mm: 10 }, target: seg(0.5, 0.2, 0.5, 0.3) }, 1600, 1200);
  assert.ok(Math.abs(mm - 7.5) < 1e-9);
});

test("se guarda el resultado que calcula el servidor, redondeado", () => {
  const r = parseMeasurement({ label: " Lesión ", points: { ref: seg(0.1, 0.5, 0.2, 0.5), target: seg(0.3, 0.2, 0.4, 0.2), refMm: 10 }, valueMm: 999 }, 1600, 1200);
  assert.ok(r.ok && r.value.valueMm === 10 && r.value.label === "Lesión" && r.value.points.ref.mm === 10);
});

test("rechaza regla sin largo, marcas fuera de la foto, regla diminuta o fotos sin dimensiones", () => {
  const ok = { ref: seg(0.1, 0.5, 0.2, 0.5), target: seg(0.3, 0.2, 0.4, 0.2), refMm: 10 };
  assert.ok(!parseMeasurement({ points: { ...ok, refMm: 0 } }, 1600, 1200).ok);
  assert.ok(!parseMeasurement({ points: { ...ok, refMm: 5000 } }, 1600, 1200).ok);
  assert.ok(!parseMeasurement({ points: { ...ok, target: seg(0.3, 0.2, 1.4, 0.2) } }, 1600, 1200).ok);
  assert.ok(!parseMeasurement({ points: { ...ok, ref: seg(0.1, 0.5, 0.101, 0.5) } }, 1600, 1200).ok);
  assert.ok(!parseMeasurement({ points: ok }, 0, 0).ok);
  assert.ok(!parseMeasurement({ points: { ref: seg(0.1, 0.5, 0.2, 0.5) } }, 1600, 1200).ok);
  assert.ok(!parseMeasurement({ kind: "raro", points: ok }, 1600, 1200).ok);
});

test("la evaluación es peor / igual / mejor, de hoy o antes, nunca futura", () => {
  assert.ok(parseAssessment({ value: "mejor" }, "2026-12-09").ok);
  const r = parseAssessment({ value: "igual", on: "2026-11-01", note: " ok " }, "2026-12-09");
  assert.ok(r.ok && r.value.on === "2026-11-01" && r.value.note === "ok");
  assert.ok(!parseAssessment({ value: "excelente" }, "2026-12-09").ok);
  assert.ok(!parseAssessment({ value: "mejor", on: "2027-01-01" }, "2026-12-09").ok);
  assert.ok(!parseAssessment({ value: "mejor", on: "ayer" }, "2026-12-09").ok);
});

test("la migración 0031 limita la evaluación a peor / igual / mejor y una por fecha", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync("src/lib/db/migrations/0031_photo_measurements_assessments.sql", "utf8");
  assert.match(sql, /CHECK \(value IN \('peor', 'igual', 'mejor'\)\)/);
  assert.match(sql, /UNIQUE \(case_id, assessed_on\)/);
});
