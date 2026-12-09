import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";

// Mide la RECUPERACIÓN de evidencia sobre los casos validados. Uso: npm run evidence:eval [especialidad]
//  - con_evidencia: ¿entre los fragmentos recuperados hay alguno de las fuentes esperadas? (recall@K)
//  - sin_evidencia: ¿no se recupera nada? (abstención). Ajustá EVIDENCE_MIN_RANK hasta que esto y el recall convivan.
// No llama al modelo: mide solo la búsqueda. La calidad de las sugerencias la revisa el referente.
config({ path: ".env" });
config({ path: ".env.local", override: true });

const { CasesFile, measurable, sourceOfChunk } = await import("../src/lib/evidence/cases");
const { retrieveEvidence } = await import("../src/lib/evidence");

const spec = process.argv[2] ?? "dermatologia";
const file = CasesFile.parse(JSON.parse(readFileSync(join(process.cwd(), "evidence", spec, "_casos.json"), "utf8")));
const cases = measurable(file.casos);
console.log(`${file.casos.length} casos, ${cases.length} validados y medibles.`);
if (!cases.length) {
  console.log("Nada para medir: el referente tiene que completar `esperado.fuentes` y pasar `estado` a \"validado\".");
  process.exit(0);
}

let hit = 0, withEv = 0, abstained = 0, noEv = 0;
for (const c of cases) {
  const ficha = [...c.ficha.antecedentes, ...c.ficha.medicacion, ...c.ficha.alergias].join(" ");
  const got = await retrieveEvidence(spec, c.dictado.join(" "), ficha);
  const sources = [...new Set(got.map((g) => sourceOfChunk(g.chunkId)))];
  if (c.tipo === "sin_evidencia") {
    noEv++;
    const ok = got.length === 0;
    if (ok) abstained++;
    console.log(`${ok ? "✓" : "✗"} ${c.id} (abstención): ${got.length} fragmentos`);
  } else {
    withEv++;
    const ok = c.esperado.fuentes.some((s) => sources.includes(s));
    if (ok) hit++;
    console.log(`${ok ? "✓" : "✗"} ${c.id}: esperaba ${c.esperado.fuentes.join(", ")}; recuperó ${sources.join(", ") || "nada"}`);
  }
}
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : "n/a");
console.log(`\nRecall con evidencia: ${hit}/${withEv} (${pct(hit, withEv)})  ·  Abstención: ${abstained}/${noEv} (${pct(abstained, noEv)})`);
process.exit(0);
