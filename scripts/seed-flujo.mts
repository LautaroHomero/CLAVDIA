import { config } from "dotenv";
import { randomUUID } from "node:crypto";

// Guion de PRUEBA del recorrido completo (turno → recordatorio → pre-consulta → consulta → firma),
// encima de `db:seed-demo`. Crea gente con nombre propio y una contraseña de prueba para probar cada caso nuevo:
//
//   Ana Prueba     DNI 30000001  turno HOY con la Dra. Prueba, confirmado y con pre-consulta.
//                                Alérgica a penicilina y AINEs, toma acenocumarol → dictá
//                                "te receto amoxicilina e ibuprofeno" y la firma tiene que frenar.
//                                Tiene historia propia y de otro consultorio (compartida).
//   Bruno Faltón   DNI 30000002  turno HOY sin confirmar, faltó 3 veces → "Suele faltar".
//   Carla Espera   DNI 30000003  turno en ~12 días y anotada en la lista de espera.
//   Diego Cancela  DNI 30000004  turno MAÑANA: cancelalo y a Carla le llega la oferta.
//   Elena Nueva    DNI 30000005  sin turnos: para reservar o anotarse en la lista.
//   Dra. Prueba Klavdia  medico.prueba@demo.clavdia.test      (Clínica médica)
//   Recepción Prueba     recepcion.prueba@demo.clavdia.test
// Todos con la contraseña de prueba (DEMO_PASSWORD, o la de abajo). Se borra junto con la demo: `npm run db:seed-demo -- --clean`.
config({ path: ".env" });
config({ path: ".env.local", override: true });

const url = process.env.DATABASE_URL ?? "";
if (!url) throw new Error("Falta DATABASE_URL.");
if (process.env.NODE_ENV === "production" || /prod/i.test(url)) throw new Error("Solo para desarrollo.");

const { getSql } = await import("../src/lib/db/connection");
const repo = await import("../src/lib/db/repo");
const journey = await import("../src/lib/db/journey-repo");
const { hashPassword } = await import("../src/lib/auth/password");
const sql = getSql();
const DEMO = "@demo.clavdia.test";
const PASSWORD = process.env.DEMO_PASSWORD ?? "clavdia flujo de prueba 2026";

if ((await sql`SELECT 1 FROM users WHERE email = ${"medico.prueba" + DEMO}`).length) {
  console.log("El guion ya está cargado. Para empezar de cero: npm run db:seed-demo -- --clean, después db:seed-demo y db:seed-flujo.");
  process.exit(0);
}

const orgs = (await sql`SELECT id, name FROM organizations WHERE id LIKE 'org\_%' ORDER BY id`) as unknown as { id: string; name: string }[];
if (!orgs.length) throw new Error("No hay consultorios. Creá uno desde la app o corré db:seed-demo.");
// Los consultorios de la demo (no uno real tuyo); si no están, los primeros que haya.
const A = orgs.find((o) => o.id === "org_palermo") ?? orgs[0];
const B = orgs.find((o) => o.id === "org_belgrano") ?? orgs.find((o) => o.id !== A.id); // historia compartida

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
const now = new Date();
const minutesFromNow = (m: number) => {
  const d = new Date(now.getTime() + m * 60000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  return d;
};
const daysAgo = (n: number, h = 10) => {
  const d = new Date(now);
  d.setDate(d.getDate() - n);
  d.setHours(h, 0, 0, 0);
  return d;
};

// ─────────────────────────────── equipo ───────────────────────────────
const passwordHash = await hashPassword(PASSWORD);
const { provider: dra } = await repo.createProfessional({
  organizationId: A.id,
  name: "Dra. Prueba Klavdia",
  specialty: "Clínica médica",
  roomLabel: "Consultorio 1",
  email: "medico.prueba" + DEMO,
  dni: "29999001",
  phone: "+5491150000001",
  passwordHash,
});
const recep = await repo.createUser({ name: "Recepción Prueba", email: "recepcion.prueba" + DEMO, role: "recepcion", passwordHash, dni: "29999002" });
await repo.addMembership({ userId: recep.id, organizationId: A.id, role: "recepcion" });

// Otro profesional en el segundo consultorio, para la historia compartida.
const otherProv = B
  ? ((await sql`SELECT id, name FROM providers WHERE organization_id = ${B.id} AND active = 1 LIMIT 1`)[0] as { id: string; name: string } | undefined)
  : undefined;

// ─────────────────────────────── pacientes ───────────────────────────────
async function patient(fullName: string, dni: string, f: { allergies?: string[]; conditions?: string[]; meds?: [string, string][]; orgs: string[] }) {
  const p = await repo.createPatient({
    fullName, dni, dateOfBirth: "1968-05-14", coverage: "OSDE 310", phone: `+54911${dni.slice(-8)}`,
    email: `${fullName.toLowerCase().replace(/[^a-z]+/g, ".")}${DEMO}`,
  });
  await repo.updatePatient(p.id, { allergies: f.allergies ?? [], activeConditions: f.conditions ?? [] });
  for (const [name, dose] of f.meds ?? []) await repo.addMedication({ patientId: p.id, name, dose, chronic: true });
  const u = await repo.ensurePatientLogin({ patientId: p.id, name: fullName, email: p.email, dni: p.dni, phone: p.phone });
  await repo.updateUserPassword(u.id, passwordHash);
  for (const o of f.orgs) await repo.joinPatientOrg(p.id, o);
  return p;
}

const ana = await patient("Ana Prueba", "30000001", {
  allergies: ["Penicilina", "AINEs"],
  conditions: ["Fibrilación auricular", "Hipertensión"],
  meds: [["Acenocumarol", "4 mg"], ["Enalapril", "10 mg"]],
  orgs: B ? [A.id, B.id] : [A.id],
});
const bruno = await patient("Bruno Faltón", "30000002", { orgs: [A.id] });
const carla = await patient("Carla Espera", "30000003", { conditions: ["Hipotiroidismo"], meds: [["Levotiroxina", "75 mcg"]], orgs: [A.id] });
const diego = await patient("Diego Cancela", "30000004", { orgs: [A.id] });
const elena = await patient("Elena Nueva", "30000005", { orgs: [A.id] });

// ─────────────────────────────── turnos ───────────────────────────────
/** Turno directo (sin pasar por slots), en cualquier estado. Marca el slot si existe. */
async function appt(p: { id: string }, start: Date, status: string, reason: string, opts: { org?: string; prov?: string; minutes?: number } = {}) {
  const id = "apt_" + randomUUID().slice(0, 8);
  const s = iso(start);
  const done = status === "completed";
  const end = iso(new Date(start.getTime() + (opts.minutes ?? 15) * 60000));
  await sql`
    INSERT INTO appointments (id, organization_id, patient_id, provider_id, start, duration_minutes, reason, status, price, created_via, started_at, finished_at)
    VALUES (${id}, ${opts.org ?? A.id}, ${p.id}, ${opts.prov ?? dra.id}, ${s}, 15, ${reason}, ${status}, ${done ? 20000 : 0},
            'front-desk', ${done ? s : null}, ${done ? end : null})`;
  if (status !== "cancelled") await sql`UPDATE slots SET taken = 1 WHERE provider_id = ${opts.prov ?? dra.id} AND start = ${s}`;
  return id;
}

// Hoy: Ana (confirmada, con pre-consulta) y Bruno (sin confirmar, suele faltar).
const anaToday = await appt(ana, minutesFromNow(20), "scheduled", "Dolor de garganta y fiebre");
await journey.saveIntake(anaToday, {
  motivo: "Me duele mucho la garganta y tengo fiebre",
  sintomas: "Fiebre de 38,5, dolor al tragar, me duele un poco el pecho cuando subo escaleras",
  desde: "Hace 3 días",
  medicacion: "Acenocumarol 4 mg, enalapril 10 mg. Ayer me tomé un ibuprofeno",
  estudios: "Ninguno",
  preguntas: "¿Puedo tomar antibiótico con el anticoagulante?",
});
await journey.confirmAppointment(anaToday);
await appt(bruno, minutesFromNow(50), "scheduled", "Control de presión");

// Bruno: 3 ausencias y 2 atendidos en el último año.
for (const [d, st] of [[200, "no-show"], [150, "completed"], [90, "no-show"], [60, "completed"], [20, "no-show"]] as const) {
  await appt(bruno, daysAgo(d, 11), st, "Control de presión");
}

// Duraciones medidas: la Dra. Prueba agenda 15 min pero tarda ~25 → sugerencia de duración.
for (let i = 0; i < 12; i++) await appt(elena, daysAgo(5 + i * 4, 9 + (i % 6)), "completed", "Consulta", { minutes: 24 + (i % 4) });

// Carla: turno en ~12 días, anotada en la lista de espera para adelantarlo.
const [carlaSlot] = await sql`
  SELECT id FROM slots WHERE provider_id = ${dra.id} AND taken = 0 AND start > ${iso(new Date(now.getTime() + 11 * 86400000))}
  ORDER BY start LIMIT 1`;
let carlaAppt: string | undefined;
if (carlaSlot) {
  carlaAppt = (await repo.bookSlot({ organizationId: A.id, patientId: carla.id, slotId: carlaSlot.id as string, reason: "Control de tiroides", createdVia: "front-desk" })).id;
  const before = new Date(now.getTime() + 13 * 86400000);
  await journey.upsertWaitlist({ organizationId: A.id, providerId: dra.id, patientId: carla.id, appointmentId: carlaAppt, beforeDate: iso(before).slice(0, 10) });
}

// Diego: turno mañana (por el camino normal), para cancelarlo y disparar la oferta a Carla.
const tomorrow = new Date(now);
tomorrow.setDate(tomorrow.getDate() + 1);
const [diegoSlot] = await sql`
  SELECT id FROM slots WHERE provider_id = ${dra.id} AND taken = 0 AND substr(start, 1, 10) >= ${iso(tomorrow).slice(0, 10)}
  ORDER BY start LIMIT 1`;
if (diegoSlot) await repo.bookSlot({ organizationId: A.id, patientId: diego.id, slotId: diegoSlot.id as string, reason: "Chequeo general", createdVia: "front-desk" });

// ─────────────────────────────── historia de Ana ───────────────────────────────
async function signedConsult(org: string, prov: string, when: Date, note: Record<string, string>, by: string) {
  const c = await repo.createConsultation({ organizationId: org, providerId: prov, patientId: ana.id, createdBy: by });
  await repo.markConsultationSigned(c.id, { note: note as never, executed: ["Nota guardada en el expediente"], signedBy: by });
  await sql`UPDATE consultations SET created_at = ${when.toISOString()}, signed_at = ${when.toISOString()} WHERE id = ${c.id}`;
}
await signedConsult(A.id, dra.id, daysAgo(120), {
  motivo: "Control de anticoagulación.",
  subjetivo: "Refiere buena adherencia al acenocumarol. Niega sangrados.",
  antecedentes: "",
  examen: "TA 130/80. FC 78 irregular.",
  diagnostico: "Fibrilación auricular (I48)",
  plan: "Continuar acenocumarol 4 mg. Control de RIN en 30 días.",
}, "Dra. Prueba Klavdia");
await signedConsult(A.id, dra.id, daysAgo(45), {
  motivo: "Control de presión arterial.",
  subjetivo: "Cefaleas ocasionales por la tarde.",
  antecedentes: "",
  examen: "TA 145/90.",
  diagnostico: "Hipertensión arterial esencial (I10)",
  plan: "Enalapril 10 mg. Pedido de hemograma y RIN. Control en 1 mes.",
}, "Dra. Prueba Klavdia");
if (B && otherProv) {
  await signedConsult(B.id, otherProv.id, daysAgo(70), {
    motivo: "Dolor torácico atípico.",
    subjetivo: "Dolor punzante al esfuerzo, de segundos de duración.",
    antecedentes: "",
    examen: "ECG sin cambios agudos.",
    diagnostico: "Dolor torácico en estudio (R07.4)",
    plan: "Ergometría. Volver con resultado.",
  }, otherProv.name);
  // Ana le habilitó a este consultorio ver lo que le anotaron en el otro.
  await repo.setHistorySharing(ana.id, A.id, true);
}
await sql`
  INSERT INTO lab_results (id, organization_id, patient_id, date, panel, status, summary)
  VALUES (${"lr_" + randomUUID().slice(0, 8)}, ${A.id}, ${ana.id}, ${iso(daysAgo(10)).slice(0, 10)}, 'Hemograma + RIN', 'pending-review',
          'RIN 3,4 (rango terapéutico 2-3). Hemograma sin alteraciones.')`;

console.log(`Guion cargado en ${A.name}${B ? ` (historia compartida desde ${B.name})` : ""}.`);
console.log(`  Turno de Ana hoy: ${iso(minutesFromNow(20)).slice(11, 16)} · Bruno: ${iso(minutesFromNow(50)).slice(11, 16)}`);
console.log(`  Carla en lista de espera: ${carlaAppt ? "sí" : "NO (sin horarios libres en ~12 días)"} · Diego mañana: ${diegoSlot ? "sí" : "NO (sin horarios)"}`);
console.log(`  Todos con la contraseña «${PASSWORD}». Médica: medico.prueba${DEMO} · Recepción: recepcion.prueba${DEMO} · Pacientes: DNI 30000001 a 30000005`);
process.exit(0);
