/* Quién puede cambiar el horario de un profesional: recepción sí (admin o no), un colega no. */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Actor, Provider } from "@/lib/domain/types";

mock.module("@/lib/db/repo", { namedExports: { getUser: async () => undefined, membershipsForUser: async () => [], patientOrgs: async () => [] } });
mock.module("@/lib/auth/session", { namedExports: { claimsFromRequest: async () => null } });

let canEdit: typeof import("@/lib/auth/actor").canEditProviderSchedule;
before(async () => {
  canEdit = (await import("@/lib/auth/actor")).canEditProviderSchedule;
});

const provider = { id: "prov_a", organizationId: "org_1" } as Provider;
const actor = (role: Actor["role"], o: { canAdmin?: boolean; providerId?: string; orgId?: string } = {}) =>
  ({ role, activeOrg: { id: o.orgId ?? "org_1", canAdmin: Boolean(o.canAdmin), providerId: o.providerId } }) as unknown as Actor;

test("recepción edita horarios aunque no sea admin", () => {
  assert.equal(canEdit(actor("recepcion"), provider), true);
  assert.equal(canEdit(actor("recepcion", { canAdmin: true }), provider), true);
});

test("el médico edita el suyo, no el de un colega (salvo que sea admin)", () => {
  assert.equal(canEdit(actor("medico", { providerId: "prov_a" }), provider), true);
  assert.equal(canEdit(actor("medico", { providerId: "prov_b" }), provider), false);
  assert.equal(canEdit(actor("medico", { providerId: "prov_b", canAdmin: true }), provider), true);
});

test("nadie edita horarios de otro consultorio", () => {
  assert.equal(canEdit(actor("recepcion", { orgId: "org_2", canAdmin: true }), provider), false);
});
