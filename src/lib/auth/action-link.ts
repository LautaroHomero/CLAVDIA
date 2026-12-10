import { createHmac, timingSafeEqual } from "node:crypto";
import { authSecret } from "./session";

/*
 * Links de acción que van por email / WhatsApp / push, sin login: "confirmo", "no puedo ir",
 * "contale al médico", "quiero ese horario". El link mismo es la credencial (como un magic link),
 * así que solo habilita acciones acotadas sobre ESE turno u oferta, y vence.
 *
 * Nunca muta por GET: la página muestra botones y la acción va por POST (los antivirus de mail
 * abren los links solos).
 */

export type LinkPayload =
  | { k: "turno"; a: string; exp: number } // un turno del paciente
  | { k: "oferta"; w: string; s: string; exp: number } // lista de espera: entrada + horario ofrecido
  // Fotos de evolución compartidas con el paciente: apunta a la fila de `photo_shares` (revocable y con vencimiento).
  | { k: "share"; i: string; exp: number }
  // El QR de la cámara: el celular del profesional saca fotos de evolución de ESE paciente (corta vida).
  | {
      k: "foto";
      o: string; // consultorio
      p: string; // paciente
      v: string; // profesional
      u: string; // usuario que generó el QR
      t: string; // tratamiento
      ar: string; // zona
      an: string; // ángulo
      s: string; // momento
      d: string; // fecha de la foto
      vis: boolean; // visible para el paciente
      c?: string; // consulta abierta, si hay
      r?: string; // foto de referencia (la anterior), para el contorno
      exp: number;
    };

const b64 = (v: Buffer | string) => Buffer.from(v).toString("base64url");
const mac = (body: string) => b64(createHmac("sha256", `link:${authSecret()}`).update(body).digest());

export function signLink(p: LinkPayload): string {
  const body = b64(JSON.stringify(p));
  return `${body}.${mac(body)}`;
}

export function verifyLink(token: string): LinkPayload | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(mac(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as LinkPayload;
    return typeof p.exp === "number" && p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

/** URL absoluta si hay APP_URL (para mails/WhatsApp); si no, la ruta (sirve dentro de la app). */
export function linkUrl(token: string): string {
  const base = (process.env.APP_URL ?? "").replace(/\/+$/, "");
  return `${base}/t/${token}`;
}
