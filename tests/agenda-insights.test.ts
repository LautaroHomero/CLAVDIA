import { test } from "node:test";
import assert from "node:assert/strict";
import { atNoShowRisk, suggestedMinutes } from "@/lib/domain/agenda-insights";

test("duración sugerida: solo con datos y si se aleja 5 min o más", () => {
  assert.equal(suggestedMinutes({ count: 5, medianMinutes: 30, scheduledMinutes: 15 }), null);
  assert.equal(suggestedMinutes({ count: 20, medianMinutes: 17, scheduledMinutes: 15 }), null);
  assert.equal(suggestedMinutes({ count: 20, medianMinutes: 22, scheduledMinutes: 15 }), 25);
  assert.equal(suggestedMinutes({ count: 20, medianMinutes: 9, scheduledMinutes: 20 }), 10);
});

test("riesgo de ausencia: dos faltas o más y al menos una de cada cuatro", () => {
  assert.equal(atNoShowRisk({ noShows: 1, closed: 2 }), false);
  assert.equal(atNoShowRisk({ noShows: 2, closed: 4 }), true);
  assert.equal(atNoShowRisk({ noShows: 2, closed: 20 }), false);
  assert.equal(atNoShowRisk({ noShows: 0, closed: 0 }), false);
});
