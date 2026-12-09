import { config } from "dotenv";

// Cifra los datos clínicos que se guardaron antes de activar DATA_ENCRYPTION_KEY.
// Idempotente: lo que ya empieza con "enc1:" se saltea. Correr una vez por entorno:
//   npm run db:encrypt
config({ path: ".env" });
config({ path: ".env.local", override: true });

if (!process.env.DATA_ENCRYPTION_KEY) {
  console.error("Falta DATA_ENCRYPTION_KEY (openssl rand -base64 32). No se cifró nada.");
  process.exit(1);
}
const { getSql } = await import("../src/lib/db/connection");
const { encryptField, isEncrypted } = await import("../src/lib/crypto/field");
const sql = getSql();

let n = 0;
const targets: [string, string[]][] = [
  ["patients", ["allergies", "active_conditions", "notes"]],
  ["consultations", ["transcript", "note"]],
];
for (const [table, cols] of targets) {
  const rows = (await sql.unsafe(`SELECT id, ${cols.join(", ")} FROM ${table}`)) as unknown as Record<string, string | null>[];
  for (const r of rows) {
    const set: Record<string, string | null> = {};
    for (const c of cols) if (r[c] !== null && !isEncrypted(r[c])) set[c] = encryptField(r[c]);
    if (Object.keys(set).length) {
      await sql`UPDATE ${sql(table)} SET ${sql(set)} WHERE id = ${r.id as string}`;
      n++;
    }
  }
}
console.log(`Listo: ${n} filas cifradas.`);
process.exit(0);
