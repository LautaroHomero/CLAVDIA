import { config } from "dotenv";
import { randomUUID } from "node:crypto";

// Datos de DEMO para un entorno de desarrollo: médicos, pacientes con ficha, turnos
// pasados y futuros, y stock con lotes. Todo lo que crea lleva el email
// «@demo.clavdia.test», así se puede borrar sin tocar tus datos reales.
//   npm run db:seed-demo            → carga (si ya está cargado, no duplica)
//   npm run db:seed-demo -- --clean → borra solo lo de demo
//   npm run db:seed-demo -- --mucho → suma ~300 pacientes con mucho historial y turnos (se puede repetir)
// Los usuarios de demo quedan SIN contraseña: ponela con `npm run user:set-password -- <email> "<contraseña>"`.
config({ path: ".env" });
config({ path: ".env.local", override: true });

const url = process.env.DATABASE_URL ?? "";
if (!url) throw new Error("Falta DATABASE_URL.");
if (process.env.NODE_ENV === "production" || /prod/i.test(url)) {
  throw new Error("Esto es solo para desarrollo. No se corre contra producción.");
}

const { getSql } = await import("../src/lib/db/connection");
const repo = await import("../src/lib/db/repo");
const stock = await import("../src/lib/db/stock-repo");
const sql = getSql();
const DEMO = "@demo.clavdia.test";
const BIG = process.argv.includes("--mucho");
const MOTIVOS = ["Control de rutina","Consulta por dolor","Seguimiento","Renovación de receta","Resultados de estudios","Primera consulta","Certificado de aptitud física","Control anual"];

// ─────────────────────────────── limpieza ───────────────────────────────
// Borra filas de tablas que cuelgan de pacientes / turnos / profesionales / usuarios. Reintenta por si
// una depende de otra (p. ej. ventas → facturas); lo que no se pueda borrar al final avisa.
async function purge(items: [table: string, col: string, ids: string[]][]) {
  let pending = items.filter((i) => i[2].length);
  for (let pass = 0; pass < 4 && pending.length; pass++) {
    const failed: typeof pending = [];
    for (const it of pending) {
      try { await sql`DELETE FROM ${sql(it[0])} WHERE ${sql(it[1])} IN ${sql(it[2])}`; }
      catch (e) { if ((e as { code?: string }).code === "23503") failed.push(it); else throw e; }
    }
    pending = failed;
  }
  if (pending.length) throw new Error("No se pudo borrar de: " + pending.map((i) => i[0]).join(", "));
}

if (process.argv.includes("--clean")) {
  const pats = (await sql`SELECT id FROM patients WHERE email LIKE ${"%" + DEMO}`).map((r) => r.id as string);
  const docs = (await sql`
    SELECT m.provider_id FROM users u JOIN memberships m ON m.user_id = u.id
    WHERE u.email LIKE ${"%" + DEMO} AND u.role = 'medico' AND m.provider_id IS NOT NULL`).map((r) => r.provider_id as string);
  const orgs = (await sql`SELECT DISTINCT organization_id FROM stock_items WHERE name LIKE ${"%·demo"}`).map((r) => r.organization_id as string);
  const demoUsers = (await sql`SELECT id FROM users WHERE email LIKE ${"%" + DEMO}`).map((r) => r.id as string);
  const aptIds = pats.length ? (await sql`SELECT id FROM appointments WHERE patient_id IN ${sql(pats)}`).map((r) => r.id as string) : [];
  if (aptIds.length) await sql`UPDATE stock_movements SET appointment_id = NULL WHERE appointment_id IN ${sql(aptIds)}`;
  await purge([
    ["patient_notices", "patient_id", pats], ["appointment_change_requests", "patient_id", pats],
    ["consultations", "patient_id", pats], ["lab_orders", "patient_id", pats], ["lab_results", "patient_id", pats],
    ["prescription_requests", "patient_id", pats], ["patient_messages", "patient_id", pats],
    ["sales", "patient_id", pats], ["invoices", "patient_id", pats],
    ["pin_reset_codes", "user_id", demoUsers], ["push_subscriptions", "user_id", demoUsers],
    ["waitlist", "patient_id", pats], ["referrals", "patient_id", pats], ["mobile_push_tokens", "user_id", demoUsers],
  ]);
  if (pats.length) {
    const apts = (await sql`SELECT id, provider_id, start, duration_minutes FROM appointments WHERE patient_id IN ${sql(pats)}`);
    for (const a of apts) {
      const end = new Date(new Date(a.start as string).getTime() + Number(a.duration_minutes) * 60000);
      const endIso = end.getFullYear() + "-" + String(end.getMonth() + 1).padStart(2, "0") + "-" + String(end.getDate()).padStart(2, "0") + "T" + String(end.getHours()).padStart(2, "0") + ":" + String(end.getMinutes()).padStart(2, "0") + ":00";
      await sql`UPDATE slots SET taken = 0 WHERE provider_id = ${a.provider_id as string} AND start >= ${a.start as string} AND start < ${endIso}`;
    }
    await sql`DELETE FROM appointments WHERE patient_id IN ${sql(pats)}`;
    await sql`DELETE FROM medications WHERE patient_id IN ${sql(pats)}`;
    await sql`DELETE FROM patient_organizations WHERE patient_id IN ${sql(pats)}`;
    await sql`DELETE FROM users WHERE patient_id IN ${sql(pats)}`;
    await sql`DELETE FROM patients WHERE id IN ${sql(pats)}`;
  }
  if (docs.length) {
    await purge([
      ["patient_notices", "appointment_id", (await sql`SELECT id FROM appointments WHERE provider_id IN ${sql(docs)}`).map((r) => r.id as string)],
      ["appointment_change_requests", "provider_id", docs], ["waitlist", "provider_id", docs],
      ["referrals", "from_provider_id", docs], ["consultations", "provider_id", docs],
      ["lab_orders", "provider_id", docs], ["sales", "provider_id", docs], ["provider_prices", "provider_id", docs],
      ["provider_settings", "provider_id", docs], ["price_list_items", "provider_id", docs],
    ]);
    await sql`DELETE FROM appointments WHERE provider_id IN ${sql(docs)}`;
    await sql`DELETE FROM slots WHERE provider_id IN ${sql(docs)}`;
    await sql`DELETE FROM provider_schedule_rules WHERE provider_id IN ${sql(docs)}`;
    await sql`DELETE FROM provider_schedule_overrides WHERE provider_id IN ${sql(docs)}`;
    await sql`DELETE FROM memberships WHERE provider_id IN ${sql(docs)}`;
    await sql`DELETE FROM providers WHERE id IN ${sql(docs)}`;
  }
  if (demoUsers.length) await sql`DELETE FROM memberships WHERE user_id IN ${sql(demoUsers)}`;
  await sql`DELETE FROM users WHERE email LIKE ${"%" + DEMO}`;
  if (orgs.length) {
    const items = (await sql`SELECT id FROM stock_items WHERE name LIKE ${"%·demo"}`).map((r) => r.id as string);
    await sql`DELETE FROM stock_movements WHERE item_id IN ${sql(items)}`;
    await sql`DELETE FROM stock_lots WHERE item_id IN ${sql(items)}`;
    await sql`DELETE FROM stock_items WHERE id IN ${sql(items)}`;
  }
  console.log(`Demo borrada: ${pats.length} pacientes, ${docs.length} profesionales.`);
  process.exit(0);
}

// ─────────────────────────────── utilidades ───────────────────────────────
let seed = 20260130;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
const nowIso = iso(new Date());
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "");


// Turnos de HOY (para que Hoy / Agenda tengan algo que mostrar): 3–4 por profesional, en lo que queda del día.
async function addToday(): Promise<number> {
  const day = nowIso.slice(0, 10);
  const demoPats = (await sql`
    SELECT p.id, po.organization_id FROM patients p JOIN patient_organizations po ON po.patient_id = p.id
    WHERE p.email LIKE ${"%" + DEMO}`) as unknown as { id: string; organization_id: string }[];
  const provs = (await sql`SELECT id, organization_id FROM providers WHERE active = 1 AND organization_id LIKE 'org\\_%'`) as unknown as { id: string; organization_id: string }[];
  let n = 0;
  for (const prov of provs) {
    const pool = demoPats.filter((x) => x.organization_id === prov.organization_id);
    if (!pool.length) continue;
    const slots = await sql`
      SELECT id FROM slots WHERE provider_id = ${prov.id} AND taken = 0 AND start > ${nowIso} AND substr(start, 1, 10) = ${day}
      ORDER BY start LIMIT ${BIG ? 20 : 8}`;
    for (const sl of slots.filter((_, i) => BIG || i % 2 === 0).slice(0, BIG ? 8 : 4)) {
      const pt = pool[Math.floor(rnd() * pool.length)];
      try {
        await repo.bookSlot({ organizationId: prov.organization_id, patientId: pt.id, slotId: sl.id as string, reason: pick(MOTIVOS), createdVia: "front-desk" });
        n++;
      } catch (e) { if (process.env.DEBUG_SEED) console.error(e); }
    }
  }
  return n;
}

if (process.argv.includes("--today")) {
  console.log(`Turnos de hoy agregados: ${await addToday()}.`);
  process.exit(0);
}

if (!BIG && (await sql`SELECT 1 FROM users WHERE email LIKE ${"%" + DEMO} LIMIT 1`).length) {
  console.log("Ya hay datos de demo cargados. Usá --clean para borrarlos y volver a cargar.");
  process.exit(0);
}

const orgs = (await sql`SELECT id, name FROM organizations WHERE id LIKE 'org\_%' ORDER BY id`) as unknown as { id: string; name: string }[];
if (orgs.length === 0) throw new Error("No hay consultorios. Creá uno primero desde la app.");

// ─────────────────────────────── profesionales ───────────────────────────────
const DOCS = [
  ["Dra. Camila Herrera", "Pediatría", "Palermo"],
  ["Dr. Julián Acosta", "Traumatología", "Deporte"],
  ["Dra. Valeria Núñez", "Ginecología", "Belgrano"],
  ["Dr. Tomás Ibarra", "Neurología", "Belgrano"],
  ["Dr. Federico Lombardi", "Oftalmología", "Palermo"],
  ["Dra. Lucía Benítez", "Nutrición", "Deporte"],
] as const;
let dniSeq = 29100000;
const startIdx = BIG ? Number((await sql`SELECT count(*)::int AS n FROM patients WHERE email LIKE ${"%" + DEMO}`)[0].n) : 0;
const N_PACIENTES = BIG ? 300 : 40;
for (const [name, specialty, where] of BIG ? [] : DOCS) {
  const org = orgs.find((o) => o.id.toLowerCase().includes(where.toLowerCase())) ?? orgs[0];
  // El servidor de dev también genera horarios en segundo plano: si llega primero, el INSERT de
  // slots choca (23505) pero el profesional ya quedó creado y con sus horarios. Se ignora ese choque.
  try {
  await repo.createProfessional({
    organizationId: org.id, name, specialty, roomLabel: `Consultorio ${1 + Math.floor(rnd() * 6)}`,
    email: `${slug(name.replace(/^(Dra?\.)\s*/, ""))}${DEMO}`, dni: String(++dniSeq),
    phone: `+54911${String(40000000 + Math.floor(rnd() * 9999999))}`,
  });
  } catch (e) {
    if ((e as { code?: string }).code !== "23505") throw e;
  }
}
const providers = (await sql`SELECT id, organization_id, name FROM providers WHERE active = 1`) as unknown as { id: string; organization_id: string; name: string }[];

// ─────────────────────────────── pacientes ───────────────────────────────
const NOMBRES = ["Sofía","Mateo","Valentina","Benjamín","Martina","Santiago","Camila","Joaquín","Lucía","Thiago","Julieta","Facundo","Agustina","Nicolás","Florencia","Lautaro","Micaela","Franco","Delfina","Bruno","Carolina","Ramiro","Natalia","Gonzalo","Paula","Ignacio","Romina","Matías","Daniela","Sebastián"];
const APELLIDOS = ["González","Rodríguez","Fernández","López","Martínez","Pérez","Gómez","Sánchez","Díaz","Romero","Álvarez","Torres","Ruiz","Ramírez","Flores","Benítez","Acosta","Medina","Herrera","Suárez","Aguirre","Castro","Ortiz","Silva","Molina"];
const COBERTURAS = ["OSDE 310","Swiss Medical SMG20","Galeno Plata","Medifé Bronce","OMINT","Sancor Salud","Particular","IOMA","PAMI","Accord Salud"];
const ALERGIAS = ["Penicilina","Ibuprofeno","Látex","Frutos secos","Mariscos","Polen","Sulfas","Aspirina"];
const CONDICIONES = ["Hipertensión","Diabetes tipo 2","Asma","Hipotiroidismo","Migraña","Colesterol alto","Gastritis","Ansiedad","Rinitis alérgica","Lumbalgia crónica"];
const MEDS: [string, string][] = [["Enalapril","10 mg"],["Metformina","850 mg"],["Levotiroxina","75 mcg"],["Salbutamol","100 mcg"],["Atorvastatina","20 mg"],["Omeprazol","20 mg"],["Losartán","50 mg"],["Sertralina","50 mg"]];

const usedNames = new Set(
  ((await sql`SELECT name FROM users`) as unknown as { name: string }[]).map((r) => r.name.trim().toLowerCase()),
);
const patients: { id: string; orgIds: string[] }[] = [];
for (let i = startIdx; i < startIdx + N_PACIENTES; i++) {
  // users.name es único (sin distinguir mayúsculas): se repite hasta dar con un nombre libre.
  let fullName = "";
  do fullName = `${pick(NOMBRES)} ${pick(APELLIDOS)}`;
  while (usedNames.has(fullName.toLowerCase()));
  usedNames.add(fullName.toLowerCase());
  const dob = new Date(1950 + Math.floor(rnd() * 60), Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 28));
  const p = await repo.createPatient({
    fullName, dni: String(BIG ? 20000000 + i * 11 + Math.floor(rnd() * 9) : 40100000 + i * 7 + Math.floor(rnd() * 6)),
    dateOfBirth: `${dob.getFullYear()}-${pad(dob.getMonth() + 1)}-${pad(dob.getDate())}`,
    coverage: pick(COBERTURAS), phone: `+54911${String(50000000 + Math.floor(rnd() * 9999999))}`,
    email: `${slug(fullName)}.${i}${DEMO}`,
  });
  const alergias = rnd() < 0.35 ? [pick(ALERGIAS)] : [];
  const condiciones = rnd() < 0.5 ? [...new Set([pick(CONDICIONES), ...(rnd() < 0.3 ? [pick(CONDICIONES)] : [])])] : [];
  await repo.updatePatient(p.id, { allergies: alergias, activeConditions: condiciones });
  if (condiciones.length && rnd() < 0.7) {
    const [name, dose] = pick(MEDS);
    await repo.addMedication({ patientId: p.id, name, dose, chronic: true });
  }
  await repo.ensurePatientLogin({ patientId: p.id, name: fullName, email: p.email, dni: p.dni, phone: p.phone });
  const home = orgs[i % orgs.length];
  const orgIds = [home.id];
  if (rnd() < 0.25) orgIds.push(pick(orgs.filter((o) => o.id !== home.id)).id);
  for (const o of orgIds) await repo.joinPatientOrg(p.id, o);
  patients.push({ id: p.id, orgIds });
}

// ─────────────────────────────── turnos ───────────────────────────────
let past = 0, future = 0;
for (const pt of patients) {
  for (const orgId of pt.orgIds) {
    const provs = providers.filter((p) => p.organization_id === orgId);
    if (!provs.length) continue;
    // Historial: 1–3 turnos en slots ya vencidos.
    for (let k = 0, n = BIG ? 2 + Math.floor(rnd() * 6) : 1 + Math.floor(rnd() * 3); k < n; k++) {
      const prov = pick(provs);
      const [slot] = await sql`
        SELECT id, start, duration_minutes FROM slots
        WHERE provider_id = ${prov.id} AND taken = 0 AND start < ${nowIso} AND start > ${"2026-09-12T00:00:00"}
        ORDER BY random() LIMIT 1`;
      if (!slot) continue;
      const r = rnd();
      const status = r < 0.72 ? "completed" : r < 0.87 ? "cancelled" : "no-show";
      const fee = (15 + Math.floor(rnd() * 6) * 5) * 1000;
      const finished = status === "completed";
      const end = iso(new Date(new Date(slot.start as string).getTime() + Number(slot.duration_minutes) * 60000));
      await sql`
        INSERT INTO appointments (id, organization_id, patient_id, provider_id, start, duration_minutes, reason, status, price, created_via, started_at, finished_at)
        VALUES (${"apt_" + randomUUID().slice(0, 8)}, ${orgId}, ${pt.id}, ${prov.id}, ${slot.start as string}, ${Number(slot.duration_minutes)},
                ${pick(MOTIVOS)}, ${status}, ${finished ? fee : 0}, ${rnd() < 0.5 ? "front-desk" : "agent"},
                ${finished ? (slot.start as string) : null}, ${finished ? end : null})`;
      if (status !== "cancelled") await sql`UPDATE slots SET taken = 1 WHERE id = ${slot.id as string}`;
      past++;
    }
    // Próximos: 0–2 turnos a partir de mañana, por el camino normal (bookSlot).
    if (rnd() < (BIG ? 0.9 : 0.75)) {
      for (let k = 0, n = 1 + Math.floor(rnd() * (BIG ? 3 : 2)); k < n; k++) {
        const prov = pick(provs);
        const [slot] = await sql`
          SELECT id FROM slots WHERE provider_id = ${prov.id} AND taken = 0 AND start > ${nowIso} AND start < ${iso(new Date(Date.now() + 21 * 86400000))}
          ORDER BY random() LIMIT 1`;
        if (!slot) continue;
        try {
          await repo.bookSlot({ organizationId: orgId, patientId: pt.id, slotId: slot.id as string, reason: pick(MOTIVOS), createdVia: rnd() < 0.5 ? "front-desk" : "agent" });
          future++;
        } catch { /* slot tomado en el medio: se ignora */ }
      }
    }
  }
}

// ─────────────────────────────── stock ───────────────────────────────
const ITEMS: [string, string, string, number, number, number | null][] = [
  // nombre, unidad, categoría, mínimo, cantidad, días a vencer (null = no vence; negativo = vencido)
  ["Guantes de látex","caja","Descartables",3,12,540],
  ["Jeringas 5 ml","unidad","Descartables",50,35,365],
  ["Alcohol en gel","litro","Higiene",4,9,720],
  ["Barbijos quirúrgicos","caja","Descartables",5,2,400],
  ["Gasas estériles","paquete","Curación",20,60,25],
  ["Lidocaína 2%","ampolla","Medicamentos",10,18,-12],
  ["Tiras reactivas de glucosa","caja","Diagnóstico",4,6,150],
  ["Papel para camilla","rollo","Consultorio",6,14,null],
];
for (const o of BIG ? [] : orgs) {
  const actor = { id: "seed-demo", name: "Datos de demo", source: "manual" as const };
  for (const [name, unit, category, min, qty, days] of ITEMS) {
    const id = await stock.createStockItem(o.id, { name: `${name} ·demo`, unit, category, minQuantity: min });
    const exp = days === null ? null : iso(new Date(Date.now() + days * 86400000)).slice(0, 10);
    await stock.addStockLot(o.id, { itemId: id, quantity: qty, expiresOn: exp, lotCode: `L${Math.floor(1000 + rnd() * 9000)}`, note: "Carga de demo" }, actor);
  }
}

future += await addToday();

// Con --mucho, los turnos de hoy que ya pasaron de hora quedan en distintos estados del flujo
// (sala de espera, en atención, atendidos, ausentes) para probar la vista Hoy de recepción y médico.
if (BIG) {
  const rows = await sql`
    SELECT a.id, a.start FROM appointments a JOIN patients p ON p.id = a.patient_id
    WHERE p.email LIKE ${"%" + DEMO} AND a.status = 'scheduled' AND substr(a.start, 1, 10) = ${nowIso.slice(0, 10)} ORDER BY a.start`;
  let i = 0;
  for (const a of rows) {
    const st = String(a.start);
    const arrive = st < nowIso ? st : nowIso;
    const k = i++ % 5;
    if (k === 1) await sql`UPDATE appointments SET arrived_at = ${arrive} WHERE id = ${a.id as string}`;
    else if (k === 2) await sql`UPDATE appointments SET arrived_at = ${arrive}, status = 'in-progress', started_at = ${arrive} WHERE id = ${a.id as string}`;
    else if (k === 3 && st < nowIso) await sql`UPDATE appointments SET arrived_at = ${st}, status = 'completed', started_at = ${st}, finished_at = ${nowIso}, price = 20000 WHERE id = ${a.id as string}`;
  }
}
console.log(`Demo cargada: ${BIG ? "(modo --mucho) " : DOCS.length + " profesionales,"}, ${patients.length} pacientes, ${past} turnos pasados, ${future} turnos próximos, ${ITEMS.length * orgs.length} productos de stock.`);
console.log('Los usuarios de demo no tienen contraseña: ponela con `npm run user:set-password -- <email> "<contraseña>"`.');
process.exit(0);
