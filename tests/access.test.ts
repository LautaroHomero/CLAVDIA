/*
 * Permisos sobre turnos y transiciones del día: lo que más riesgo tiene de romperse en silencio.
 * La base se reemplaza por dobles en memoria (mock.module), así corre sin Supabase.
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Actor, Appointment } from "@/lib/domain/types";

let settings = { whoCanChange: "anyone", lateChangePolicy: "allow", patientBooking: null as null | string };
const slots: Record<string, { id: string; providerId: string; taken: boolean }> = {
  free: { id: "free", providerId: "prov_a", taken: false },
  taken: { id: "taken", providerId: "prov_a", taken: true },
  other: { id: "other", providerId: "prov_b", taken: false },
};
const providers: Record<string, { id: string; organizationId: string }> = {
  prov_a: { id: "prov_a", organizationId: "org_1" },
  prov_b: { id: "prov_b", organizationId: "org_2" },
};

mock.module("@/lib/db/repo", {
  namedExports: {
    getProviderSettings: async () => settings,
    getSlot: async (id: string) => slots[id],
    getProvider: async (id: string) => providers[id],
    createChangeRequest: async () => ({}),
    listChangeRequests: async () => [],
    getOrganization: async () => undefined,
  },
});
mock.module("@/lib/db/billing-repo", {
  namedExports: { catalogItemForReason: async () => null, getCatalogItem: async () => undefined },
});

let access: typeof import("@/lib/domain/appointment-access");
let booking: typeof import("@/lib/domain/booking-policy");
before(async () => {
  access = await import("@/lib/domain/appointment-access");
  booking = await import("@/lib/domain/booking-policy");
});

const inDays = (d: number) => {
  const t = new Date(Date.now() + d * 86_400_000);
  return t.toISOString().slice(0, 16); // ISO local-ish: suficiente para minutesUntil en días
};

const appt = (over: Partial<Appointment> = {}): Appointment =>
  ({
    id: "appt_1",
    organizationId: "org_1",
    patientId: "pat_1",
    providerId: "prov_a",
    slotId: "s1",
    start: inDays(3),
    status: "scheduled",
    reason: "Control",
    ...over,
  }) as Appointment;

const actor = (over: Partial<Actor>): Actor =>
  ({ userId: "u", name: "X", role: "recepcion", orgs: [], ...over }) as Actor;

const medicoA = actor({ role: "medico", activeOrg: { id: "org_1", providerId: "prov_a" } as Actor["activeOrg"] });
const medicoB = actor({ role: "medico", activeOrg: { id: "org_1", providerId: "prov_x" } as Actor["activeOrg"] });
const recepOrg1 = actor({ role: "recepcion", activeOrg: { id: "org_1" } as Actor["activeOrg"] });
const recepOrg2 = actor({ role: "recepcion", activeOrg: { id: "org_2" } as Actor["activeOrg"] });
const paciente = actor({ role: "paciente", patientId: "pat_1" });
const otroPaciente = actor({ role: "paciente", patientId: "pat_2" });

test("paciente: solo sus turnos", async () => {
  assert.equal((await access.checkAppointmentAccess(paciente, appt())).ok, true);
  const r = await access.checkAppointmentAccess(otroPaciente, appt());
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.status, 403);
});

test("paciente: si el profesional es 'solo recepción', no cambia nada", async () => {
  settings = { ...settings, whoCanChange: "staff_only" };
  try {
    assert.equal((await access.checkAppointmentAccess(paciente, appt())).ok, false);
    assert.equal((await access.checkAppointmentAccess(recepOrg1, appt())).ok, true);
  } finally {
    settings = { ...settings, whoCanChange: "anyone" };
  }
});

test("staff: solo su consultorio; médico: solo su agenda", async () => {
  assert.equal((await access.checkAppointmentAccess(recepOrg1, appt())).ok, true);
  assert.equal((await access.checkAppointmentAccess(recepOrg2, appt())).ok, false);
  assert.equal((await access.checkAppointmentAccess(medicoA, appt())).ok, true);
  assert.equal((await access.checkAppointmentAccess(medicoB, appt())).ok, false);
});

test("un turno que ya empezó o no está programado no se toca", async () => {
  assert.equal((await access.checkAppointmentAccess(recepOrg1, appt({ start: inDays(-1) }))).ok, false);
  assert.equal((await access.checkAppointmentAccess(recepOrg1, appt({ status: "cancelled" }))).ok, false);
});

test("reprogramar: horario libre, mismo profesional y consultorio", async () => {
  assert.equal((await access.checkRescheduleTarget(appt(), "free")).ok, true);
  assert.equal((await access.checkRescheduleTarget(appt(), "taken")).ok, false);
  assert.equal((await access.checkRescheduleTarget(appt(), "other")).ok, false);
  assert.equal((await access.checkRescheduleTarget(appt(), "missing")).ok, false);
});

test("política de reserva: la clínica manda, el profesional solo restringe", () => {
  assert.equal(booking.effectivePatientBooking("open", null), "open");
  assert.equal(booking.effectivePatientBooking("open", "off"), "off");
  assert.equal(booking.effectivePatientBooking("off", "open"), "off");
});
