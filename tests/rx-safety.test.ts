import { test } from "node:test";
import assert from "node:assert/strict";
import { prescriptionAlerts } from "@/lib/domain/rx-safety";

const alerts = (med: string, allergies: string[] = [], currentMeds: string[] = []) =>
  prescriptionAlerts(med, { allergies, currentMeds });

test("alergia directa y por familia bloquean (grave)", () => {
  assert.equal(alerts("Amoxicilina 500 mg", ["Penicilina"])[0]?.severity, "alta");
  assert.equal(alerts("Penicilina G benzatínica", ["penicilina"])[0]?.kind, "alergia");
  assert.equal(alerts("Diclofenac 75 mg", ["AINEs"])[0]?.severity, "alta");
  assert.equal(alerts("Bactrim forte", ["Sulfas"])[0]?.severity, "alta");
});

test("reactividad cruzada avisa como moderada", () => {
  const a = alerts("Cefalexina 500 mg", ["Alergia a penicilina"]);
  assert.equal(a.length, 1);
  assert.equal(a[0].severity, "moderada");
});

test("sin alergias registradas o 'niega' no alerta", () => {
  assert.deepEqual(alerts("Amoxicilina 500 mg", []), []);
  assert.deepEqual(alerts("Amoxicilina 500 mg", ["Niega alergias"]), []);
  assert.deepEqual(alerts("Paracetamol 1 g", ["Penicilina", "AINEs"]), []);
});

test("interacciones graves conocidas", () => {
  assert.match(alerts("Ibuprofeno 400", [], ["Acenocumarol 4 mg"])[0].message, /sangrado/);
  assert.match(alerts("Sildenafil 50 mg", [], ["Mononitrato de isosorbide"])[0].message, /hipotensión/);
  assert.match(alerts("Espironolactona 25 mg", [], ["Losartán 50 mg"])[0].message, /hiperpotasemia/);
  assert.match(alerts("Tramadol 50 mg", [], ["Sertralina 50 mg"])[0].message, /serotoninérgico/);
});

test("también contra las otras recetas de la misma consulta", () => {
  const a = prescriptionAlerts("Clonazepam 0,5 mg", { allergies: [], currentMeds: [], otherNew: ["Tramadol 50 mg"] });
  assert.match(a[0].message, /respiratoria/);
});

test("renovar lo que ya toma no es interacción consigo mismo", () => {
  assert.deepEqual(alerts("Enalapril 10 mg", [], ["Enalapril 10 mg"]), []);
});
