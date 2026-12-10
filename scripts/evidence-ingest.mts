import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";
import postgres from "postgres";
import { z } from "zod";
import { ingestSource } from "../src/lib/evidence/repo";

// Carga las fuentes de evidence/<especialidad>/*.json a la base. Uso: npm run evidence:ingest [especialidad]
// Rechaza cualquier archivo sin aval del referente (reviewedBy / reviewedOn) o con campos sin completar.
config({ path: ".env" });
config({ path: ".env.local", override: true });

const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;
if (!url) {
  console.error("Falta DATABASE_URL_DIRECT (o DATABASE_URL). Ver .env.example.");
  process.exit(1);
}

const text = z.string().trim().min(1).refine((v) => !/COMPLETAR/i.test(v), "campo sin completar");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "fecha AAAA-MM-DD");
const SourceFile = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "slug en minúsculas"),
  specialty: z.string().regex(/^[a-z0-9-]+$/),
  title: text,
  publisher: text,
  kind: z.enum(["guia_local", "guia_internacional", "revision_sistematica", "consenso", "regulatorio"]),
  url: z.string().default(""),
  publishedOn: day,
  version: z.string().default(""),
  country: z.string().default(""),
  licenseNote: text,
  reviewedBy: text,
  reviewedOn: day,
  reviewDueOn: day,
  chunks: z.array(z.object({ topic: text, recommendation: text, grade: z.string().default(""), locator: z.string().default("") })).min(1),
});

const only = process.argv[2];
const root = join(process.cwd(), "evidence");
const specialties = only ? [only] : readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

const sql = postgres(url, { prepare: false, max: 1, ssl: "require" });
let failed = false;
try {
  for (const spec of specialties) {
    const files = readdirSync(join(root, spec)).filter((f) => f.endsWith(".json") && !f.startsWith("_"));
    for (const f of files) {
      const parsed = SourceFile.safeParse(JSON.parse(readFileSync(join(root, spec, f), "utf8")));
      if (!parsed.success) {
        failed = true;
        console.error(`✗ ${spec}/${f}: ${parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join("; ")}`);
        continue;
      }
      if (parsed.data.specialty !== spec) {
        failed = true;
        console.error(`✗ ${spec}/${f}: specialty "${parsed.data.specialty}" no coincide con la carpeta`);
        continue;
      }
      const n = await ingestSource(sql, parsed.data);
      console.log(`✓ ${spec}/${f}: ${n} fragmentos`);
    }
    if (!files.length) console.log(`(${spec}: no hay fuentes para cargar todavía)`);
  }
} finally {
  await sql.end();
}
process.exit(failed ? 1 : 0);
