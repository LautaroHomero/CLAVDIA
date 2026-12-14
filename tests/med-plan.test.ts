import { test } from "node:test";
import assert from "node:assert/strict";
import { lastDay, medName, nextOccurrences, suggestPlan, timesEvery } from "../mobile/src/med-plan";

test("lee 'cada 8 horas por 7 días' de la posología", () => {
  assert.deepEqual(suggestPlan("1 comprimido cada 8 horas por 7 días"), { everyHours: 8, days: 7 });
  assert.deepEqual(suggestPlan("Tomar cada 12 hs durante 2 semanas"), { everyHours: 12, days: 14 });
});

test("lee 'N veces al día' y deja la duración abierta si no figura", () => {
  assert.deepEqual(suggestPlan("2 veces al día"), { everyHours: 12, days: null });
  assert.deepEqual(suggestPlan("una vez al día"), { everyHours: 24, days: null });
  assert.deepEqual(suggestPlan(""), { everyHours: 24, days: null });
});

test("reparte las horas desde la primera toma", () => {
  assert.deepEqual(timesEvery(8, 8), ["00:00", "08:00", "16:00"]);
  assert.deepEqual(timesEvery(12, 9), ["09:00", "21:00"]);
  assert.deepEqual(timesEvery(24, 9), ["09:00"]);
});

test("solo avisa lo que falta y respeta el tope", () => {
  const plan = { times: ["08:00", "20:00"], days: 3, startDate: "2026-12-10" };
  const now = new Date(2026, 11, 10, 12, 0);
  const occ = nextOccurrences(plan, now, 100);
  assert.equal(occ.length, 5); // 20:00 de hoy + 2 días completos
  assert.equal(occ[0].at.getHours(), 20);
  assert.equal(nextOccurrences(plan, now, 2).length, 2);
  assert.equal(lastDay(plan), "2026-12-12");
  assert.equal(nextOccurrences(plan, new Date(2026, 11, 13), 10).length, 0);
});

test("nombre corto del medicamento", () => {
  assert.equal(medName("Receta · Amoxicilina 500 mg · 21 comp"), "Amoxicilina 500 mg");
});
