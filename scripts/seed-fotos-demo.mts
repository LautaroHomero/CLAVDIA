import { config } from "dotenv";
import { createHash } from "node:crypto";
import sharp from "sharp";

// Fotos de EJEMPLO para ver la evolución con fotos en tu local: un seguimiento «Botox» con 3 fotos (antes, después y
// control) de un paciente del Consultorio Belgrano, vistas por el Dr. Tomás Ibarra. Son ilustraciones generadas acá
// (no son personas reales): la frente va perdiendo arrugas, y cada foto está un poco corrida y con otra escala para
// que se vea qué hace «Alinear caras». Cada una trae una regla de 5 mm por marca en el borde inferior, para probar «Medir».
//   npx tsx scripts/seed-fotos-demo.mts            → carga (si ya está, no duplica)
//   npx tsx scripts/seed-fotos-demo.mts --clean    → borra lo de este ejemplo
config({ path: ".env" });
config({ path: ".env.local", override: true });
const url = process.env.DATABASE_URL ?? "";
if (!url || process.env.NODE_ENV === "production" || /prod/i.test(url)) throw new Error("Solo para desarrollo.");

const { getSql } = await import("../src/lib/db/connection");
const pr = await import("../src/lib/db/progress-repo");
const { putObject } = await import("../src/lib/storage/progress-storage");

const ORG = "org_belgrano";
const PROVIDER = "prov_2d38fa6a";
const USER = "u_5fab6848";
const sql = getSql();

if (process.argv.includes("--clean")) {
  await sql`DELETE FROM photo_measurements WHERE photo_id IN (SELECT id FROM progress_photos WHERE note LIKE '[demo]%')`;
  await sql`DELETE FROM photo_shares WHERE provider_id = ${PROVIDER} AND created_by = 'demo'`;
  await sql`DELETE FROM progress_photos WHERE note LIKE '[demo]%'`;
  console.log("Fotos de ejemplo borradas.");
  process.exit(0);
}

const [pat] = (await sql`
  SELECT p.id, p.full_name FROM patients p JOIN patient_organizations po ON po.patient_id = p.id
  WHERE po.organization_id = ${ORG} ORDER BY (p.full_name ILIKE '%Gómez%') DESC, p.full_name LIMIT 1`) as unknown as { id: string; full_name: string }[];
if (!pat) throw new Error("No hay pacientes en el Consultorio Belgrano: corré `npm run db:seed-demo`.");

const exists = await pr.listProgressPhotos(pat.id, ORG, PROVIDER);
if (exists.some((p) => p.note.startsWith("[demo]"))) {
  console.log(`Ya hay fotos de ejemplo para ${pat.full_name}.`);
  process.exit(0);
}

const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);

function face({ scale, dx, dy, rot, lines, glabella }: { scale: number; dx: number; dy: number; rot: number; lines: number; glabella: boolean }): string {
  const brow = (x: number, s: number) => `<path d="M${x - 60 * s} 478 Q${x} ${462} ${x + 60 * s} 478" stroke="#2b1d14" stroke-width="13" fill="none" stroke-linecap="round"/>`;
  const forehead = Array.from({ length: lines }, (_, i) => `<path d="M650 ${380 + i * 20} Q800 ${368 + i * 20} 950 ${380 + i * 20}" stroke="#a8745a" stroke-width="5" fill="none" stroke-linecap="round" opacity="0.8"/>`).join("");
  const gl = glabella ? `<path d="M772 452 L776 500 M828 452 L824 500" stroke="#a8745a" stroke-width="5" stroke-linecap="round" opacity="0.8"/>` : "";
  const ticks = Array.from({ length: 11 }, (_, i) => `<rect x="${70 + i * 60}" y="${1090}" width="3" height="${i % 2 === 0 ? 34 : 22}" fill="#222"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200" viewBox="0 0 1600 1200">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfd8e3"/><stop offset="1" stop-color="#9fb0c4"/></linearGradient></defs>
  <rect width="1600" height="1200" fill="url(#bg)"/>
  <g transform="translate(${800 + dx} ${600 + dy}) rotate(${rot}) scale(${scale}) translate(-800 -600)">
    <path d="M470 1200 Q520 930 700 880 L900 880 Q1080 930 1130 1200 Z" fill="#3b5a7a"/>
    <rect x="725" y="790" width="150" height="130" rx="40" fill="#d49a78"/>
    <ellipse cx="552" cy="580" rx="34" ry="60" fill="#d9a281"/><ellipse cx="1048" cy="580" rx="34" ry="60" fill="#d9a281"/>
    <ellipse cx="800" cy="560" rx="250" ry="320" fill="#e3b08e"/>
    <path d="M548 520 Q540 240 800 232 Q1060 240 1052 520 Q1030 360 800 340 Q570 360 548 520Z" fill="#2b1d14"/>
    ${forehead}${gl}${brow(710, 1)}${brow(890, 1)}
    <ellipse cx="710" cy="545" rx="40" ry="21" fill="#fff"/><circle cx="710" cy="545" r="16" fill="#5b3a23"/><circle cx="710" cy="545" r="7" fill="#111"/>
    <ellipse cx="890" cy="545" rx="40" ry="21" fill="#fff"/><circle cx="890" cy="545" r="16" fill="#5b3a23"/><circle cx="890" cy="545" r="7" fill="#111"/>
    <path d="M800 560 Q775 650 765 690 Q800 710 835 690 Q825 650 800 560" fill="none" stroke="#b9805f" stroke-width="7" stroke-linecap="round"/>
    <path d="M700 790 Q800 840 900 790" stroke="#a24b4b" stroke-width="14" fill="none" stroke-linecap="round"/>
  </g>
  <rect x="55" y="1070" width="680" height="90" rx="8" fill="#f4efe2" opacity="0.95"/>${ticks}
</svg>`;
}

const shots = [
  { back: 60, stage: "antes" as const, note: "Antes de la primera sesión", f: { scale: 1, dx: 0, dy: 0, rot: 0, lines: 5, glabella: true } },
  { back: 46, stage: "despues" as const, note: "14 días después: primer control", f: { scale: 0.9, dx: 70, dy: 25, rot: 4, lines: 2, glabella: false } },
  { back: 14, stage: "control" as const, note: "Control a los 2 meses", f: { scale: 1.08, dx: -50, dy: -20, rot: -3, lines: 1, glabella: false } },
];

const now = new Date().toISOString();
if (!(await pr.hasPhotoConsent(pat.id, ORG))) await pr.recordPhotoConsent({ patientId: pat.id, organizationId: ORG, scope: "clinico", recordedBy: USER, at: now });
const caseId = await pr.findOrCreateCase({ organizationId: ORG, patientId: pat.id, providerId: PROVIDER, treatment: "Botox", area: "Frente y entrecejo", startedOn: day(60), createdAt: now });

for (const s of shots) {
  const png = Buffer.from(face(s.f));
  const full = await sharp(png).jpeg({ quality: 84 }).toBuffer();
  const thumb = await sharp(png).resize(320).jpeg({ quality: 70 }).toBuffer();
  const { photo, paths } = await pr.addPendingPhoto({
    organizationId: ORG, patientId: pat.id, providerId: PROVIDER, caseId, createdBy: USER, treatment: "Botox", area: "Frente y entrecejo",
    angle: "frente", stage: s.stage, takenOn: day(s.back), sessionOn: day(60), note: `[demo] ${s.note}`, width: 1600, height: 1200,
    visibleToPatient: true, consultationId: null, createdAt: now,
  });
  await putObject(paths.full, full);
  await putObject(paths.thumb, thumb);
  await pr.confirmPhotoUpload(photo.id, createHash("sha256").update(full).digest("hex"), now);
}
console.log(`Listo: 3 fotos de «Botox» para ${pat.full_name}.`);
process.exit(0);
