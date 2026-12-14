/*
 * Mensajes que ve la persona: sin ids internos, sin estados en inglés, y los errores
 * del navegador (red caída, respuesta no JSON) traducidos.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { errorText, flowLabel, msg, statusPhrase, whenLabel } from "@/lib/domain/messages";

test("whenLabel: hoy, mañana y otro día", () => {
  assert.equal(whenLabel("2026-12-14T15:00:00", "2026-12-14"), "hoy a las 15:00");
  assert.equal(whenLabel("2026-12-15T09:30:00", "2026-12-14"), "mañana a las 9:30");
  assert.equal(whenLabel("2026-12-17T10:00:00", "2026-12-14"), "jue 17/12 a las 10:00");
  assert.equal(whenLabel("2027-01-01T08:00:00", "2026-12-31"), "mañana a las 8:00");
});

test("horario vencido: sin id y con qué hacer", () => {
  const m = msg.slotPast(whenLabel("2026-12-14T15:00:00", "2026-12-14"));
  assert.equal(m, "El horario de hoy a las 15:00 ya pasó. Elegí uno más adelante.");
  assert.doesNotMatch(m, /slot_/);
});

test("estados en castellano", () => {
  for (const s of ["scheduled", "in-progress", "cancelled", "completed", "no-show", "left"]) {
    const m = msg.appointmentNotPending(s);
    assert.doesNotMatch(m, new RegExp(`\\b${s}\\b`), `${s} quedó en inglés: ${m}`);
  }
  assert.equal(statusPhrase("cancelled"), "fue cancelado");
  assert.equal(flowLabel("no-show"), "ausente");
  assert.match(msg.flowNotAllowed("completed", "waiting"), /atendido.*sala de espera/);
});

test("errorText traduce fallas de red y respuestas no JSON", () => {
  assert.match(errorText(new TypeError("Failed to fetch")), /conectar/);
  assert.match(errorText(new TypeError("Load failed")), /conectar/);
  assert.match(errorText(new SyntaxError("Unexpected token '<', \"<!DOCTYPE\"... is not valid JSON")), /servidor/);
  assert.equal(errorText(new Error("Ese horario ya pasó.")), "Ese horario ya pasó.");
  assert.equal(errorText(undefined, "No se pudo."), "No se pudo.");
});
