/*
 * Historias clínicas importadas (PDF): se suben desde la ficha de UN paciente, las ve solo el profesional que las
 * cargó, se verifica que sean PDF sin contraseña y no se carga dos veces el mismo archivo.
 */
import { before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

interface FakeDoc {
  id: string;
  organizationId: string;
  patientId: string;
  providerId: string;
  storagePath: string;
  uploaded: boolean;
  createdAt: string;
  filename: string;
  sha256?: string;
  deleted?: boolean;
}
const docs = new Map<string, FakeDoc>();
const objects = new Map<string, Buffer>();
let seq = 0;

mock.module("@/lib/audit", { namedExports: { audit: async () => {} } });
mock.module("@/lib/domain/clock", { namedExports: { realNowIso: () => "2026-12-11T10:00:00.000Z" } });
mock.module("@/lib/db/imported-docs-repo", {
  namedExports: {
    DOC_REMOVE_DAYS: 7,
    addPendingDoc: async (d: { organizationId: string; patientId: string; providerId: string; filename: string; createdAt: string }) => {
      const id = `doc_${++seq}`;
      const path = `${d.organizationId}/${d.patientId}/${id}.pdf`;
      docs.set(id, { id, ...d, storagePath: path, uploaded: false });
      return { doc: { id, filename: d.filename }, path };
    },
    getDocOwner: async (id: string) => (docs.get(id)?.deleted ? null : (docs.get(id) ?? null)),
    findDuplicateDoc: async (patientId: string, orgId: string, providerId: string, sha: string, except: string) =>
      [...docs.values()].find((d) => d.uploaded && !d.deleted && d.patientId === patientId && d.organizationId === orgId && d.providerId === providerId && d.sha256 === sha && d.id !== except) ?? null,
    confirmDocUpload: async (id: string, sha: string) => {
      Object.assign(docs.get(id)!, { sha256: sha, uploaded: true });
    },
    deleteImportedDoc: async (id: string) => {
      docs.get(id)!.deleted = true;
    },
  },
});
mock.module("@/lib/storage/progress-storage", {
  namedExports: {
    storageConfigured: () => true,
    createSignedUploadUrl: async (p: string) => `https://bucket.test/${p}?sig=1`,
    createSignedReadUrl: async (p: string) => `https://bucket.test/${p}?read=1`,
    downloadObject: async (p: string) => objects.get(p) ?? null,
    removeObjects: async (ps: string[]) => ps.forEach((p) => objects.delete(p)),
  },
});

let d: typeof import("@/lib/domain/imported-docs");
before(async () => {
  d = await import("@/lib/domain/imported-docs");
});
beforeEach(() => {
  docs.clear();
  objects.clear();
});

const who = { organizationId: "o1", patientId: "pa1", providerId: "pr1", userId: "u1" };
const PDF = (extra = "") => Buffer.from(`%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n${extra}\n%%EOF`);

/** Prepara y "sube" un archivo, como lo hace el navegador. */
async function upload(bytes: Buffer, w = who) {
  const prep = await d.prepareDoc(w, { filename: "historia.pdf", size: bytes.length });
  assert.ok(prep.ok);
  const doc = [...docs.values()].at(-1)!;
  objects.set(doc.storagePath, bytes);
  return doc.id;
}

test("preparar: solo PDF y hasta 50 MB", async () => {
  const word = await d.prepareDoc(who, { filename: "historia.docx", size: 1000 });
  assert.ok(!word.ok && word.code === "formato" && word.status === 400);
  const grande = await d.prepareDoc(who, { filename: "historia.pdf", size: d.MAX_DOC_BYTES + 1 });
  assert.ok(!grande.ok && grande.code === "tamano" && grande.status === 413);
  const vacio = await d.prepareDoc(who, { filename: "historia.pdf", size: 0 });
  assert.ok(!vacio.ok);
  const ok = await d.prepareDoc(who, { filename: "Historia.PDF", size: 2_400_000, period: "2019 a 2024" });
  assert.ok(ok.ok && ok.upload.startsWith("https://bucket.test/o1/pa1/"));
});

test("confirmar: PDF válido queda visible", async () => {
  const id = await upload(PDF());
  assert.deepEqual(await d.confirmDoc(who, id, false), { ok: true });
  assert.ok(docs.get(id)!.uploaded);
});

test("confirmar: un archivo que no es PDF se rechaza y se borra", async () => {
  const id = await upload(Buffer.from("esto no es un pdf"));
  const r = await d.confirmDoc(who, id, false);
  assert.ok(!r.ok && r.code === "ilegible");
  assert.ok(docs.get(id)!.deleted);
  assert.equal(objects.size, 0);
});

test("confirmar: un PDF con contraseña se rechaza con su propio aviso", async () => {
  const id = await upload(PDF("trailer << /Encrypt 5 0 R >>"));
  const r = await d.confirmDoc(who, id, false);
  assert.ok(!r.ok && r.code === "protegido" && r.status === 422);
  assert.ok(docs.get(id)!.deleted);
});

test("confirmar: el mismo archivo dos veces avisa, y se puede importar igual", async () => {
  const first = await upload(PDF());
  assert.ok((await d.confirmDoc(who, first, false)).ok);
  const second = await upload(PDF());
  const r = await d.confirmDoc(who, second, false);
  assert.ok(!r.ok && r.code === "duplicado" && r.status === 409 && r.existing?.filename === "historia.pdf");
  assert.ok(!docs.get(second)!.deleted, "queda subido por si elige «Importar igual»");
  assert.deepEqual(await d.confirmDoc(who, second, true), { ok: true });
});

test("solo el profesional que lo cargó, en ese paciente y consultorio, puede confirmarlo, abrirlo o quitarlo", async () => {
  const id = await upload(PDF());
  for (const other of [{ ...who, providerId: "pr2" }, { ...who, organizationId: "o2" }, { ...who, patientId: "pa2" }]) {
    assert.equal((await d.confirmDoc(other, id, false) as { status?: number }).status, 404);
  }
  assert.ok((await d.confirmDoc(who, id, false)).ok);
  for (const other of [{ ...who, providerId: "pr2" }, { ...who, organizationId: "o2" }, { ...who, patientId: "pa2" }]) {
    assert.equal(((await d.openDoc(other, id)) as { status?: number }).status, 404);
    assert.equal(((await d.removeDoc(other, id)) as { status?: number }).status, 404);
  }
  const open = await d.openDoc(who, id);
  assert.ok(open.ok && open.url.includes("read=1"));
});

test("un documento pendiente (sin verificar) no se puede abrir", async () => {
  const id = await upload(PDF());
  assert.equal(((await d.openDoc(who, id)) as { status?: number }).status, 404);
});

test("quitar: libre durante 7 días; después ya es parte de la historia", async () => {
  const id = await upload(PDF());
  assert.ok((await d.confirmDoc(who, id, false)).ok);
  assert.ok((await d.removeDoc(who, id)).ok);
  assert.ok(docs.get(id)!.deleted);

  const old = await upload(PDF("otro"));
  assert.ok((await d.confirmDoc(who, old, false)).ok);
  docs.get(old)!.createdAt = "2026-11-01T10:00:00.000Z";
  const r = await d.removeDoc(who, old);
  assert.ok(!r.ok && r.status === 409);
  assert.ok(!docs.get(old)!.deleted);
});

test("detección de PDF y de cifrado", () => {
  assert.ok(d.looksLikePdf(PDF()));
  assert.ok(!d.looksLikePdf(Buffer.from("<html>")));
  assert.ok(d.isEncryptedPdf(PDF("/Encrypt")));
  assert.ok(!d.isEncryptedPdf(PDF()));
});
