/* Evolución con fotos: quién puede ver/gestionar una foto y qué se valida al cargar. */
import { before, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { Actor } from "@/lib/domain/types";

mock.module("@/lib/db/progress-repo", {
  namedExports: { ANGLES: ["frente", "otro"], STAGES: ["antes", "despues", "control"], MAX_PHOTO_BYTES: 2_000_000, MAX_THUMB_BYTES: 200_000 },
});

let p: typeof import("@/lib/domain/progress");
before(async () => {
  p = await import("@/lib/domain/progress");
});

const photo = { id: "f1", organizationId: "o1", providerId: "pr1", patientId: "pa1", visibleToPatient: false };
const medico = (providerId: string, orgId = "o1") => ({ role: "medico", activeOrg: { id: orgId, providerId } }) as unknown as Actor;
const paciente = (patientId: string) => ({ role: "paciente", patientId }) as unknown as Actor;
const recepcion = { role: "recepcion", activeOrg: { id: "o1" } } as unknown as Actor;

test("solo el profesional que cargó la foto la gestiona", () => {
  assert.ok(p.canManagePhoto(medico("pr1"), photo));
  assert.ok(!p.canManagePhoto(medico("pr2"), photo));
  assert.ok(!p.canManagePhoto(medico("pr1", "o2"), photo));
  assert.ok(!p.canManagePhoto(recepcion, photo));
});

test("el paciente ve su foto solo si el profesional la dejó visible", () => {
  assert.ok(!p.canViewPhoto(paciente("pa1"), photo));
  assert.ok(p.canViewPhoto(paciente("pa1"), { ...photo, visibleToPatient: true }));
  assert.ok(!p.canViewPhoto(paciente("pa2"), { ...photo, visibleToPatient: true }));
  assert.ok(!p.canViewPhoto(recepcion, { ...photo, visibleToPatient: true }));
});

test("la edición rechaza tratamiento vacío y fechas futuras", () => {
  assert.equal(p.parsePatch({ treatment: "  " }, "2026-12-09").ok, false);
  assert.equal(p.parsePatch({ takenOn: "2027-01-01" }, "2026-12-09").ok, false);
  assert.equal(p.parsePatch({ stage: "nada" }, "2026-12-09").ok, false);
  const ok = p.parsePatch({ note: "mejor", stage: "control", visibleToPatient: true }, "2026-12-09");
  assert.ok(ok.ok && ok.value.stage === "control" && ok.value.visibleToPatient === true);
});

test("la carga exige JPEG y tratamiento", async () => {
  const f = new FormData();
  f.set("image", new Blob([new Uint8Array([0x89, 0x50, 0x4e])]), "x.png");
  f.set("thumb", new Blob([new Uint8Array([0x89, 0x50, 0x4e])]), "y.png");
  assert.equal((await p.parseUpload(f, "2026-12-09")).ok, false);
  f.set("treatment", "Botox");
  const r = await p.parseUpload(f, "2026-12-09");
  assert.ok(!r.ok && r.status === 415);
  const jpg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]);
  f.set("image", jpg, "x.jpg");
  f.set("thumb", jpg, "y.jpg");
  assert.ok((await p.parseUpload(f, "2026-12-09")).ok);
});
