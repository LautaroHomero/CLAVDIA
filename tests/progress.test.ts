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

test("la carga exige tratamiento y valida fechas", () => {
  assert.equal(p.parseUploadMeta({}, "2026-12-09").ok, false);
  assert.equal(p.parseUploadMeta({ treatment: "Botox", takenOn: "2027-01-01" }, "2026-12-09").ok, false);
  assert.equal(p.parseUploadMeta({ treatment: "Botox", angle: "x" }, "2026-12-09").ok, false);
  const r = p.parseUploadMeta({ treatment: " Botox ", consent: true }, "2026-12-09");
  assert.ok(r.ok && r.value.treatment === "Botox" && r.value.consent && r.value.takenOn === "2026-12-09" && r.value.visibleToPatient);
});

test("sin consentimiento registrado no se carga la primera foto", () => {
  assert.equal(p.consentDecision(false, false), "required");
  assert.equal(p.consentDecision(false, true), "record");
  assert.equal(p.consentDecision(true, false), "ok");
});

test("lo subido al bucket tiene que ser un JPEG del tamaño permitido", () => {
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
  const ok = p.verifyUploadedJpeg(jpg, 100);
  assert.ok(ok.ok && ok.value.sha256.length === 64);
  const png = p.verifyUploadedJpeg(new Uint8Array([0x89, 0x50, 0x4e]), 100);
  assert.ok(!png.ok && png.status === 415);
  const big = p.verifyUploadedJpeg(jpg, 3);
  assert.ok(!big.ok && big.status === 413);
  assert.ok(!p.verifyUploadedJpeg(new Uint8Array(), 100).ok);
});

test("la ruta en el bucket cuelga de consultorio y paciente", async () => {
  const { photoPaths } = await import("@/lib/storage/progress-storage");
  assert.deepEqual(photoPaths("o1", "pa1", "ph_1"), { full: "o1/pa1/ph_1.jpg", thumb: "o1/pa1/ph_1.thumb.jpg" });
});

test("la migración 0030 crea un caso por tratamiento y deja el bucket privado", async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync("src/lib/db/migrations/0030_progress_cases_storage.sql", "utf8");
  assert.match(sql, /GROUP BY organization_id, patient_id, provider_id, lower\(treatment\)/);
  assert.match(sql, /UPDATE progress_photos p SET case_id/);
  assert.match(sql, /'progress-photos', 'progress-photos', false/);
  assert.doesNotMatch(sql, /DROP COLUMN/); // data/thumb se quitan recién con la migración de datos verificada
});
