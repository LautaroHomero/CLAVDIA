/* Franjas de un día: extender un horario no puede fallar por "se superponen". */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeWindows, validateWindows } from "@/lib/db/slots";

const w = (startTime: string, endTime: string) => ({ startTime, endTime });

test("una franja que pisa a otra la extiende", () => {
  assert.deepEqual(mergeWindows([w("09:00", "13:00"), w("09:00", "18:00")]), [w("09:00", "18:00")]);
});

test("franjas pegadas se unen; con corte quedan separadas", () => {
  assert.deepEqual(mergeWindows([w("13:00", "18:00"), w("09:00", "13:00")]), [w("09:00", "18:00")]);
  assert.deepEqual(mergeWindows([w("14:00", "18:00"), w("09:00", "13:00")]), [w("09:00", "13:00"), w("14:00", "18:00")]);
});

test("una contenida en otra no cambia nada", () => {
  assert.deepEqual(mergeWindows([w("09:00", "18:00"), w("10:00", "11:00")]), [w("09:00", "18:00")]);
});

test("lo unido siempre pasa la validación", () => {
  assert.equal(validateWindows(mergeWindows([w("08:00", "12:00"), w("11:30", "20:00"), w("19:00", "21:00")])), null);
});

test("duración y descanso: separan los turnos y no ofrecen uno que se pase de la franja", async () => {
  const { desiredSlotsForDay } = await import("@/lib/db/slots");
  const starts = desiredSlotsForDay("p", "2026-05-11", [{ startTime: "09:00", endTime: "10:30" }], {
    slotMinutes: 20,
    breakMinutes: 10,
  }).map((s) => s.start.slice(11, 16));
  assert.deepEqual(starts, ["09:00", "09:30", "10:00"]);
  const long = desiredSlotsForDay("p", "2026-05-11", [{ startTime: "09:00", endTime: "10:30" }], { slotMinutes: 60 });
  assert.equal(long.length, 1);
});

test("un turno ya dado no se pisa al cambiar la duración", async () => {
  const { overlapsBusy } = await import("@/lib/db/slots");
  const busy = [{ start: "2026-05-11T09:30:00", durationMinutes: 30 }];
  assert.equal(overlapsBusy("2026-05-11T09:20:00", 20, 0, busy), true);
  assert.equal(overlapsBusy("2026-05-11T09:00:00", 30, 0, busy), false);
  assert.equal(overlapsBusy("2026-05-11T09:00:00", 30, 5, busy), true); // sin descanso antes del turno dado
  assert.equal(overlapsBusy("2026-05-11T10:00:00", 20, 0, busy), false);
});

test("práctica larga: cuenta los descansos intermedios; duración y descanso con límites", async () => {
  const { slotsNeeded, validateTiming } = await import("@/lib/db/slots");
  assert.equal(slotsNeeded(60, 30), 2);
  assert.equal(slotsNeeded(50, 20, 10), 2); // 20 + 10 + 20
  assert.equal(slotsNeeded(51, 20, 10), 3);
  assert.equal(slotsNeeded(undefined, 20, 10), 1);
  assert.equal(validateTiming(30, 0), null);
  assert.ok(validateTiming(7, 0));
  assert.ok(validateTiming(30, 61));
});
