/*
 * Reglas que no dependen de la base: transiciones del día (scheduling.ts) y que una aprobación
 * solo sirva una vez, en su consultorio y para lo que se aprobó (approvals/registry.ts).
 */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";

const noop = async () => undefined;
const stubs = (names: string[]) => Object.fromEntries(names.map((n) => [n, noop]));

mock.module("@/lib/db/repo", {
  namedExports: stubs([
    "bookSlot", "cancelAppointmentById", "clearNoticesForAppointment", "setAppointmentStatus", "markArrived",
    "reopenAppointment", "startAttention", "finishAttention", "earlierOpeningToday", "getAppointment", "getSlot",
    "listPatientNotices", "priceForReason", "providerAgenda", "restoreCancelledAppointment", "replacePatientNotice",
    "setAppointmentPrice",
  ]),
});
mock.module("@/lib/db/billing-repo", { namedExports: stubs(["getCatalogItem"]) });
mock.module("@/lib/notify/push", { namedExports: stubs(["sendPushToPatient"]) });
mock.module("@/lib/domain/waitlist", { namedExports: stubs(["offerFreedSlot"]) });
mock.module("@/lib/domain/appointment-notifications", {
  namedExports: stubs(["notifyAppointmentBooked", "notifyAppointmentCancelled", "notifyAppointmentRescheduled"]),
});

// Base en memoria para pending_requests: entiende las dos sentencias que usa consumeApproval.
type Req = { organization_id: string; kind: string; status: string; resolved_at: string; response: string; subject_id: string | null };
const db = new Map<string, Req>();
const fakeSql = (strings: TemplateStringsArray, ...vals: unknown[]) => {
  const q = strings.join("?");
  if (q.includes("SELECT organization_id")) {
    const r = db.get(vals[0] as string);
    return Promise.resolve(r ? [r] : []);
  }
  if (q.includes("UPDATE pending_requests SET response")) {
    const [next, token, prev] = vals as string[];
    const r = db.get(token);
    if (!r || r.response !== prev) return Promise.resolve([]);
    r.response = next;
    return Promise.resolve([{ token }]);
  }
  throw new Error(`consulta no esperada: ${q}`);
};
mock.module("@/lib/db/connection", { namedExports: { getSql: () => fakeSql } });

let scheduling: typeof import("@/lib/domain/scheduling");
let approvals: typeof import("@/lib/approvals/registry");
before(async () => {
  scheduling = await import("@/lib/domain/scheduling");
  approvals = await import("@/lib/approvals/registry");
});

const TODAY = "2026-12-02";

test("flujo del día: de programado a sala de espera solo el mismo día", () => {
  const hoy = { status: "scheduled" as const, arrivedAt: undefined, start: `${TODAY}T10:00` };
  const manana = { ...hoy, start: "2026-12-03T10:00" };
  assert.deepEqual(scheduling.allowedFlow(hoy, TODAY), ["waiting", "in-progress", "no-show", "cancelled"]);
  assert.deepEqual(scheduling.allowedFlow(manana, TODAY), ["cancelled"]);
});

test("flujo del día: llegó = sala de espera; cancelado no se reabre", () => {
  const llego = { status: "scheduled" as const, arrivedAt: `${TODAY}T09:55`, start: `${TODAY}T10:00` };
  assert.equal(scheduling.flowState(llego), "waiting");
  assert.ok(scheduling.allowedFlow(llego, TODAY).includes("in-progress"));
  assert.deepEqual(scheduling.allowedFlow({ status: "cancelled", arrivedAt: undefined, start: `${TODAY}T10:00` }, TODAY), []);
});

const approved = (subject: string | null, org = "org_1", hoursAgo = 1): Req => ({
  organization_id: org,
  kind: "approval",
  status: "resolved",
  resolved_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  response: JSON.stringify({ approved: true, respondedBy: "Dra. X", responderRole: "medico" }),
  subject_id: subject,
});

test("aprobación: sirve una sola vez, para ese paciente", async () => {
  db.set("tok1", approved("pat_1"));
  assert.equal((await approvals.consumeApproval("tok1", "org_1", "pat_1")).ok, true);
  const again = await approvals.consumeApproval("tok1", "org_1", "pat_1");
  assert.equal(again.ok, false);
});

test("aprobación: no se gasta en otro paciente ni en otro consultorio", async () => {
  db.set("tok2", approved("pat_1"));
  assert.equal((await approvals.consumeApproval("tok2", "org_1", "pat_2")).ok, false);
  assert.equal((await approvals.consumeApproval("tok2", "org_2", "pat_1")).ok, false);
  // Sigue sin usar: la de verdad todavía sirve.
  assert.equal((await approvals.consumeApproval("tok2", "org_1", "pat_1")).ok, true);
});

test("aprobación: sin sujeto, rechazada o vencida no sirve", async () => {
  db.set("tok3", approved(null));
  assert.equal((await approvals.consumeApproval("tok3", "org_1", "pat_1")).ok, false);
  db.set("tok4", { ...approved("pat_1"), response: JSON.stringify({ approved: false }) });
  assert.equal((await approvals.consumeApproval("tok4", "org_1", "pat_1")).ok, false);
  db.set("tok5", approved("pat_1", "org_1", 30));
  assert.equal((await approvals.consumeApproval("tok5", "org_1", "pat_1")).ok, false);
  assert.equal((await approvals.consumeApproval(undefined, "org_1", "pat_1")).ok, false);
});
