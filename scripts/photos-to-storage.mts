import { createHash } from "node:crypto";
import { config } from "dotenv";
import postgres from "postgres";
import { downloadObject, photoPaths, putObject } from "../src/lib/storage/progress-storage";

// Sube al bucket las fotos de evolución que todavía tienen sus bytes en la base (BYTEA), verifica cada una
// bajándola y comparando la huella, y recién entonces vacía `data` / `thumb`. Idempotente.
config({ path: ".env" });
config({ path: ".env.local", override: true });

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;
if (!url || !process.env.R2_ACCOUNT_ID || !process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY) {
  console.error("Faltan DATABASE_URL_DIRECT o las credenciales de R2 (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY). Ver .env.example.");
  process.exit(1);
}
const sql = postgres(url, { prepare: false, max: 1, ssl: "require" });

let ok = 0;
let failed = 0;
try {
  const rows = (await sql`
    SELECT id, organization_id, patient_id, data, thumb FROM progress_photos
    WHERE storage_path IS NULL AND data IS NOT NULL AND length(data) > 0`) as unknown as {
    id: string; organization_id: string; patient_id: string; data: Buffer; thumb: Buffer;
  }[];
  for (const r of rows) {
    const paths = photoPaths(r.organization_id, r.patient_id, r.id);
    try {
      await putObject(paths.full, r.data);
      await putObject(paths.thumb, r.thumb);
      const back = await downloadObject(paths.full);
      const sha = createHash("sha256").update(r.data).digest("hex");
      if (!back || createHash("sha256").update(back).digest("hex") !== sha) throw new Error("la huella no coincide");
      await sql`UPDATE progress_photos SET storage_path = ${paths.full}, thumb_path = ${paths.thumb}, sha256 = ${sha}, data = NULL, thumb = NULL WHERE id = ${r.id}`;
      ok++;
    } catch (e) {
      failed++;
      console.error(`✗ ${r.id}: ${(e as Error).message}`);
    }
  }
  console.log(`Fotos migradas: ${ok}. Con error: ${failed}. Pendientes antes de correr: ${rows.length}.`);
} finally {
  await sql.end();
}
