/*
 * Red de seguridad de recetas: alergias e interacciones, SIN IA (reglas fijas, mismo resultado
 * siempre). Corre en el servidor al proponer una receta y otra vez al firmarla.
 *
 * Qué NO es: no reemplaza el criterio del profesional ni una base de interacciones completa.
 * Las tablas de abajo cubren las alergias más frecuentes y las interacciones graves más
 * conocidas en la práctica ambulatoria. Para producción, reemplazar `INTERACTIONS` por un
 * vademécum con API (y mantener esta misma interfaz).
 *
 * Política: cualquier alerta bloquea la emisión hasta que el profesional la reconozca
 * explícitamente (al firmar). Por chat, una receta con alerta no se emite: va por la Consulta.
 */

export interface RxAlert {
  kind: "alergia" | "interaccion";
  severity: "alta" | "moderada";
  message: string;
}

/** minúsculas, sin tildes, sin signos: "Amoxicilina + Ác. clavulánico" → "amoxicilina ac clavulanico". */
export const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const has = (med: string, names: readonly string[]) => {
  const m = ` ${norm(med)} `;
  return names.some((n) => m.includes(` ${norm(n)}`));
};

// ---------------------------------------------------------------------------
// Familias de drogas
// ---------------------------------------------------------------------------

const PENICILINAS = ["penicilina", "amoxicilina", "ampicilina", "dicloxacilina", "flucloxacilina", "oxacilina", "piperacilina", "sultamicilina", "bencilpenicilina", "benzatinica"];
const CEFALOSPORINAS = ["cefalexina", "cefadroxilo", "cefuroxima", "cefixima", "ceftriaxona", "cefazolina", "cefotaxima", "ceftazidima", "cefepime", "cefaclor"];
const CARBAPENEMS = ["imipenem", "meropenem", "ertapenem"];
const SULFAS = ["sulfametoxazol", "cotrimoxazol", "trimetoprima sulfametoxazol", "bactrim", "sulfadiazina"];
const AINES = ["ibuprofeno", "diclofenac", "diclofenaco", "naproxeno", "ketorolac", "ketoprofeno", "dexketoprofeno", "meloxicam", "piroxicam", "indometacina", "aspirina", "acido acetilsalicilico", "aas"];
const MACROLIDOS = ["azitromicina", "claritromicina", "eritromicina"];
const QUINOLONAS = ["ciprofloxacina", "levofloxacina", "norfloxacina", "moxifloxacina", "ofloxacina"];
const DIPIRONA = ["dipirona", "metamizol"];

const ANTICOAG = ["warfarina", "acenocumarol", "apixaban", "rivaroxaban", "dabigatran", "edoxaban"];
const CUMARINICOS = ["warfarina", "acenocumarol"];
const IPDE5 = ["sildenafil", "tadalafil", "vardenafil"];
const NITRATOS = ["nitroglicerina", "isosorbide", "dinitrato de isosorbide", "mononitrato de isosorbide"];
const IECA_ARA = ["enalapril", "lisinopril", "ramipril", "captopril", "perindopril", "losartan", "valsartan", "telmisartan", "irbesartan", "candesartan", "olmesartan"];
const AHORRADORES_K = ["espironolactona", "eplerenona", "amilorida", "triamtereno", "cloruro de potasio"];
const ISRS_IRSN = ["sertralina", "fluoxetina", "escitalopram", "citalopram", "paroxetina", "fluvoxamina", "venlafaxina", "desvenlafaxina", "duloxetina"];
const SEROTONINERGICOS = ["tramadol", "linezolid", "fenelzina", "tranilcipromina", "selegilina"];
const LITIO = ["litio", "carbonato de litio"];
const TIAZIDAS = ["hidroclorotiazida", "clortalidona", "indapamida"];
const METOTREXATO = ["metotrexato"];
const TRIMETOPRIMA = ["trimetoprima", "cotrimoxazol", "bactrim"];
const ESTATINAS_3A4 = ["simvastatina", "lovastatina"];
const INHIB_3A4 = ["claritromicina", "eritromicina", "itraconazol", "ketoconazol"];
const CLOPIDOGREL = ["clopidogrel"];
const OMEPRAZOL = ["omeprazol", "esomeprazol"];
const BENZOS = ["alprazolam", "clonazepam", "diazepam", "lorazepam", "bromazepam", "midazolam", "zolpidem"];
const OPIOIDES = ["tramadol", "codeina", "morfina", "oxicodona", "metadona", "fentanilo", "tapentadol"];
const POTENCIAN_CUMARINICOS = ["metronidazol", "cotrimoxazol", "bactrim", "fluconazol", "amiodarona"];

// ---------------------------------------------------------------------------
// Alergias: lo que figura en la ficha → familias que bloquea
// ---------------------------------------------------------------------------

/** Término de la ficha (normalizado, por prefijo) → drogas que lo disparan, y si es por reactividad cruzada. */
const ALLERGY_GROUPS: { match: string; drugs: readonly string[]; cross?: readonly string[]; label: string }[] = [
  { match: "penicilin", drugs: PENICILINAS, cross: [...CEFALOSPORINAS, ...CARBAPENEMS], label: "penicilinas" },
  { match: "betalactam", drugs: [...PENICILINAS, ...CEFALOSPORINAS, ...CARBAPENEMS], label: "betalactámicos" },
  { match: "amoxicilin", drugs: PENICILINAS, cross: CEFALOSPORINAS, label: "penicilinas" },
  { match: "cefalospor", drugs: CEFALOSPORINAS, cross: PENICILINAS, label: "cefalosporinas" },
  { match: "sulf", drugs: SULFAS, label: "sulfonamidas" },
  { match: "aine", drugs: AINES, label: "AINEs" },
  { match: "antiinflamatorio", drugs: AINES, label: "AINEs" },
  { match: "aspirina", drugs: ["aspirina", "acido acetilsalicilico", "aas"], cross: AINES, label: "aspirina" },
  { match: "acido acetilsalicilico", drugs: ["aspirina", "acido acetilsalicilico", "aas"], cross: AINES, label: "aspirina" },
  { match: "ibuprofeno", drugs: ["ibuprofeno"], cross: AINES, label: "ibuprofeno" },
  { match: "diclofenac", drugs: ["diclofenac", "diclofenaco"], cross: AINES, label: "diclofenac" },
  { match: "macrolid", drugs: MACROLIDOS, label: "macrólidos" },
  { match: "quinolon", drugs: QUINOLONAS, label: "quinolonas" },
  { match: "dipirona", drugs: DIPIRONA, label: "dipirona" },
  { match: "metamizol", drugs: DIPIRONA, label: "dipirona" },
];

export function allergyAlerts(medication: string, allergies: readonly string[]): RxAlert[] {
  const out: RxAlert[] = [];
  for (const raw of allergies) {
    const a = norm(raw);
    if (a.length < 3 || /^(no|niega|ninguna|nkda|sin)\b/.test(a)) continue;
    // 1) Coincidencia directa: la ficha dice "Amoxicilina" y se receta amoxicilina.
    const direct = a.split(" ").filter((w) => w.length >= 5).some((w) => norm(medication).includes(w));
    if (direct) {
      out.push({ kind: "alergia", severity: "alta", message: `Alergia registrada: ${raw}. ${medication} coincide.` });
      continue;
    }
    // 2) Por familia (y reactividad cruzada).
    for (const g of ALLERGY_GROUPS) {
      if (!a.includes(g.match)) continue;
      if (has(medication, g.drugs)) {
        out.push({ kind: "alergia", severity: "alta", message: `Alergia registrada: ${raw}. ${medication} es de la familia de ${g.label}.` });
        break;
      }
      if (g.cross && has(medication, g.cross)) {
        out.push({
          kind: "alergia",
          severity: "moderada",
          message: `Alergia registrada: ${raw}. ${medication} puede tener reactividad cruzada con ${g.label}.`,
        });
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Interacciones graves conocidas
// ---------------------------------------------------------------------------

const INTERACTIONS: { a: readonly string[]; b: readonly string[]; severity: RxAlert["severity"]; risk: string }[] = [
  { a: ANTICOAG, b: AINES, severity: "alta", risk: "mayor riesgo de sangrado" },
  { a: CUMARINICOS, b: POTENCIAN_CUMARINICOS, severity: "alta", risk: "aumenta el efecto anticoagulante (controlar RIN)" },
  { a: IPDE5, b: NITRATOS, severity: "alta", risk: "hipotensión grave" },
  { a: IECA_ARA, b: AHORRADORES_K, severity: "alta", risk: "hiperpotasemia" },
  { a: ISRS_IRSN, b: SEROTONINERGICOS, severity: "alta", risk: "síndrome serotoninérgico" },
  { a: LITIO, b: [...AINES, ...IECA_ARA, ...TIAZIDAS], severity: "alta", risk: "toxicidad por litio" },
  { a: METOTREXATO, b: TRIMETOPRIMA, severity: "alta", risk: "toxicidad medular" },
  { a: ESTATINAS_3A4, b: INHIB_3A4, severity: "alta", risk: "miopatía / rabdomiólisis" },
  { a: BENZOS, b: OPIOIDES, severity: "alta", risk: "depresión respiratoria" },
  { a: CLOPIDOGREL, b: OMEPRAZOL, severity: "moderada", risk: "menor efecto del clopidogrel" },
];

export function interactionAlerts(medication: string, others: readonly string[]): RxAlert[] {
  const out: RxAlert[] = [];
  for (const other of others) {
    if (norm(other) === norm(medication)) continue;
    for (const r of INTERACTIONS) {
      if ((has(medication, r.a) && has(other, r.b)) || (has(medication, r.b) && has(other, r.a))) {
        out.push({ kind: "interaccion", severity: r.severity, message: `${medication} + ${other}: ${r.risk}.` });
      }
    }
  }
  // Dos AINEs a la vez: duplicación.
  if (has(medication, AINES)) {
    const dup = others.find((o) => norm(o) !== norm(medication) && has(o, AINES));
    if (dup) out.push({ kind: "interaccion", severity: "moderada", message: `${medication} + ${dup}: dos antiinflamatorios a la vez.` });
  }
  return out;
}

/**
 * Alertas de una receta contra la ficha (alergias + medicación actual) y las otras recetas de la
 * misma consulta.
 */
export function prescriptionAlerts(
  medication: string,
  ctx: { allergies: readonly string[]; currentMeds: readonly string[]; otherNew?: readonly string[] },
): RxAlert[] {
  return [
    ...allergyAlerts(medication, ctx.allergies),
    ...interactionAlerts(medication, [...ctx.currentMeds, ...(ctx.otherNew ?? [])]),
  ];
}
