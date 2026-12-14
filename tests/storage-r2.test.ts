import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

/** Firma de URLs de Cloudflare R2: bucket privado, URLs de vida corta, sin credenciales en la URL. */
describe("storage R2", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  test("las URLs firmadas llevan firma y vencimiento, y no filtran el secreto", async () => {
    process.env.R2_ACCOUNT_ID = "acct123";
    process.env.R2_ACCESS_KEY_ID = "AKIATEST";
    process.env.R2_SECRET_ACCESS_KEY = "super-secreto";
    process.env.R2_BUCKET = "fotos";
    const { createSignedUploadUrl, createSignedReadUrl, storageConfigured, storageOrigin } = await import("@/lib/storage/progress-storage");
    assert.equal(storageConfigured(), true);
    assert.equal(storageOrigin(), "https://acct123.r2.cloudflarestorage.com");

    const put = new URL(await createSignedUploadUrl("org_a/pat_b/photo_c.jpg"));
    assert.equal(put.origin, "https://acct123.r2.cloudflarestorage.com");
    assert.equal(put.pathname, "/fotos/org_a/pat_b/photo_c.jpg");
    assert.equal(put.searchParams.get("X-Amz-Expires"), String(15 * 60));
    assert.ok(put.searchParams.get("X-Amz-Signature"));
    assert.ok(!put.href.includes("super-secreto"));

    const get = new URL((await createSignedReadUrl("org_a/pat_b/photo_c.jpg", 60)) ?? "");
    assert.equal(get.searchParams.get("X-Amz-Expires"), "60");
    assert.ok(get.searchParams.get("X-Amz-Signature"));
  });

  test("sin credenciales no hay R2 (en desarrollo cae al disco local)", async () => {
    for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]) delete process.env[k];
    const { storageOrigin } = await import("@/lib/storage/progress-storage");
    assert.equal(storageOrigin(), "");
  });
});
