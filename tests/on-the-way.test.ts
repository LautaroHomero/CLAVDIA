/* "Estoy en camino": solo el dueño del turno, el día del turno y mientras sigue programado. */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Actor, Appointment } from "@/lib/domain/types";

const today = "2026-05-10";
let appt: Appointment | undefined;
const marked: string[] = [];

mock.module("@/lib/db/repo", {
  namedExports: {
    getAppointment: async () => appt,
    getOrganization: async () => undefined,
    getPatient: async () => undefined,
    getProvider: async () => undefined,
    getSlot: async () => undefined,
  },
});
mock.module("@/lib/db/journey-repo", {
  namedExports: {
    INTAKE_FIELDS: [],
    confirmAppointment: async () => {},
    markOnTheWay: async (id: string) => void marked.push(id),
    getJourney: async () => undefined,
    getWaitlistEntry: async () => undefined,
    saveIntake: async () => {},
    setWaitlistStatus: async () => {},
    upsertWaitlist: async () => {},
  },
});
mock.module("@/lib/domain/clock", {
  namedExports: { todayIso: () => today, minutesUntil: () => 60 },
});
mock.module("@/lib/domain/appointment-access", {
  namedExports: {
    changeRequestMessage: () => "",
    checkAppointmentAccess: async () => ({ ok: true }),
    needsSignOff: async () => false,
    requestChange: async () => ({}),
  },
});
mock.module("@/lib/domain/appointment-notifications", { namedExports: { fmtWhen: () => "" } });
mock.module("@/lib/domain/scheduling", {
  namedExports: { bookAppointment: async () => {}, cancelAppointment: async () => {}, rescheduleAppointment: async () => {} },
});

let journey: typeof import("@/lib/domain/patient-journey");
before(async () => {
  journey = await import("@/lib/domain/patient-journey");
});

const base = (over: Partial<Appointment> = {}) =>
  ({ id: "appt_1", patientId: "pat_1", status: "scheduled", start: `${today}T10:00:00`, ...over }) as Appointment;
const paciente = { role: "paciente", patientId: "pat_1" } as Actor;
const status = async (actor: Actor) => {
  const r = await journey.announceOnTheWay(actor, "appt_1");
  return r.ok ? 200 : r.status;
};

test("en camino: el dueño, hoy", async () => {
  appt = base();
  assert.equal(await status(paciente), 200);
  assert.deepEqual(marked, ["appt_1"]);
});

test("en camino: ni otro paciente ni el equipo", async () => {
  appt = base();
  marked.length = 0;
  assert.equal(await status({ role: "paciente", patientId: "pat_2" } as Actor), 403);
  assert.equal(await status({ role: "recepcion" } as Actor), 403);
  assert.deepEqual(marked, []);
});

test("en camino: solo programado y solo el día del turno", async () => {
  marked.length = 0;
  appt = base({ status: "cancelled" });
  assert.equal(await status(paciente), 409);
  appt = base({ start: "2026-05-11T10:00:00" });
  assert.equal(await status(paciente), 409);
  appt = undefined;
  assert.equal(await status(paciente), 404);
  assert.deepEqual(marked, []);
});
