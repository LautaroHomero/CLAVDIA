/* "Klavdia resolvió": el texto de cada acción registrada del agente. */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";

mock.module("@/lib/audit", { namedExports: { audit: async () => {} } });
mock.module("@/lib/db/records-repo", { namedExports: { listAgentActions: async () => [] } });
mock.module("@/lib/db/repo", { namedExports: { getPatientNames: async () => new Map() } });

let activity: typeof import("@/lib/domain/agent-activity");
before(async () => {
  activity = await import("@/lib/domain/agent-activity");
});

test("reservó, reprogramó y canceló, con el día del turno", () => {
  const today = "2026-11-30"; // lunes
  const line = (kind: "agent.book" | "agent.cancel" | "agent.reschedule", start: string) =>
    activity.agentActionLine({ kind, start }, "Julia Díaz", today);
  assert.equal(line("agent.book", "2026-12-01T16:30:00"), "Reservó a Julia Díaz el martes 16:30");
  assert.equal(line("agent.reschedule", "2026-12-14T10:00:00"), "Reprogramó a Julia Díaz para el lunes 14/12 10:00");
  assert.equal(line("agent.cancel", "2026-12-01T16:30:00"), "Canceló el turno de Julia Díaz del martes 16:30");
  assert.equal(line("agent.cancel", "2026-11-30T16:30:00"), "Canceló el turno de Julia Díaz de hoy 16:30");
});
