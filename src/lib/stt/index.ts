/*
 * Transcripción de la consulta en el servidor, con separación de voces (diarización).
 *
 * Por qué en el servidor y no la Web Speech API del navegador:
 *   - en Chrome ese audio lo procesa Google, sin acuerdo de confidencialidad;
 *   - no separa hablantes (había que adivinarlo por el tono);
 *   - solo anda en Chrome/Safari y se corta.
 *
 * El audio NO se guarda: llega por tramos, se transcribe y se descarta. Solo queda el texto
 * (cifrado, en `consultations.transcript`).
 *
 * Proveedor intercambiable (`STT_PROVIDER`):
 *   - `cloudflare` (por defecto si está configurado): Whisper large v3 turbo en Workers AI,
 *     ~USD 0,0005 por minuto y ~214 min/día gratis. No separa voces: el modelo de la nota las
 *     deduce del diálogo (ver scribe.md). Es la opción elegida por costo.
 *   - `deepgram`: Nova-3 con diarización, ~USD 0,0043 por minuto. Mejor separación de voces.
 * Sin ninguno configurado, la consulta vuelve al dictado del navegador (como antes).
 */

export interface SttUtterance {
  /** Hablante según el proveedor. Solo es consistente DENTRO de un mismo tramo de audio. */
  speaker: number;
  text: string;
  /** Segundos desde el inicio del tramo. */
  start: number;
  end: number;
}

interface SttProvider {
  name: string;
  transcribe(audio: ArrayBuffer, mime: string, context?: string): Promise<SttUtterance[]>;
}

const deepgram = (key: string): SttProvider => ({
  name: "deepgram",
  async transcribe(audio, mime) {
    const params = new URLSearchParams({
      model: process.env.DEEPGRAM_MODEL ?? "nova-3",
      language: process.env.STT_LANGUAGE ?? "es",
      diarize: "true",
      utterances: "true",
      smart_format: "true",
      punctuate: "true",
    });
    const res = await fetch(`https://api.deepgram.com/v1/listen?${params}`, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": mime },
      body: audio,
    });
    if (!res.ok) throw new Error(`deepgram ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as {
      results?: { utterances?: { speaker?: number; transcript?: string; start?: number; end?: number }[] };
    };
    return (j.results?.utterances ?? [])
      .map((u) => ({ speaker: u.speaker ?? 0, text: (u.transcript ?? "").trim(), start: u.start ?? 0, end: u.end ?? 0 }))
      .filter((u) => u.text);
  },
});

/** Workers AI necesita el audio en base64 dentro de un JSON. */
const cloudflare = (accountId: string, token: string): SttProvider => ({
  name: "cloudflare",
  async transcribe(audio, _mime, context) {
    const model = process.env.CLOUDFLARE_STT_MODEL ?? "@cf/openai/whisper-large-v3-turbo";
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        audio: Buffer.from(audio).toString("base64"),
        language: process.env.STT_LANGUAGE ?? "es",
        // Contexto para que acierte términos médicos, nombres de remedios y el voseo, y para que
        // el tramo siga con coherencia el anterior.
        initial_prompt: context ?? BASE_PROMPT,
        vad_filter: true,
      }),
    });
    if (!res.ok) throw new Error(`cloudflare ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as {
      result?: { text?: string; segments?: { text?: string; start?: number; end?: number }[] };
    };
    const segs = j.result?.segments ?? [];
    const out = segs.length
      ? segs.map((g) => ({ speaker: 0, text: (g.text ?? "").trim(), start: g.start ?? 0, end: g.end ?? 0 }))
      : [{ speaker: 0, text: (j.result?.text ?? "").trim(), start: 0, end: 0 }];
    return out.filter((u) => u.text);
  },
});

function provider(): SttProvider | null {
  const want = process.env.STT_PROVIDER;
  const cf =
    process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_AI_TOKEN
      ? cloudflare(process.env.CLOUDFLARE_ACCOUNT_ID, process.env.CLOUDFLARE_AI_TOKEN)
      : null;
  const dg = process.env.DEEPGRAM_API_KEY ? deepgram(process.env.DEEPGRAM_API_KEY) : null;
  if (want === "deepgram") return dg ?? cf;
  if (want === "cloudflare") return cf ?? dg;
  return cf ?? dg;
}

/** ¿Hay transcripción en el servidor? Si no, la UI usa el dictado del navegador. */
export const sttConfigured = (): boolean => provider() !== null;

/** Tope por tramo: la UI corta cada ~1 min (a 32 kbps son ~250 KB); esto deja margen de sobra. */
export const MAX_CHUNK_BYTES = 3_500_000;

const BASE_PROMPT =
  "Consulta médica en español rioplatense entre un profesional de la salud y su paciente. " +
  "Vocabulario: presión arterial, frecuencia cardíaca, saturación, glucemia, hemoglobina glicosilada, " +
  "electrocardiograma, ecografía, radiografía, hemograma, miligramos, comprimidos, cada ocho horas.";

/**
 * Pista para Whisper (máx. ~220 tokens): vocabulario médico, los remedios y alergias del paciente
 * (los nombres de remedios son lo que más erra) y el final del tramo anterior para dar continuidad.
 */
export function sttContext(args: { medications?: string[]; allergies?: string[]; previousText?: string }): string {
  const parts = [BASE_PROMPT];
  if (args.medications?.length) parts.push(`Medicación del paciente: ${args.medications.join(", ")}.`);
  if (args.allergies?.length) parts.push(`Alergias: ${args.allergies.join(", ")}.`);
  let out = parts.join(" ").slice(0, 600);
  if (args.previousText) out += ` ${args.previousText.slice(-300)}`;
  return out;
}

export async function transcribeChunk(audio: ArrayBuffer, mime: string, context?: string): Promise<SttUtterance[]> {
  const p = provider();
  if (!p) throw new Error("La transcripción en el servidor no está configurada.");
  return p.transcribe(audio, mime, context);
}
