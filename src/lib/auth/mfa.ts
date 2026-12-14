import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Segundo factor (TOTP, RFC 6238) — el código de 6 dígitos de una app autenticadora (Google Authenticator,
 * Authy, 1Password, Microsoft Authenticator…). Es opcional: cada persona del equipo lo activa desde Mi
 * perfil, y `MFA_REQUIRED=on` lo vuelve obligatorio para médicos y secretaría (ver `mfaRequiredFor`).
 *
 * Sin dependencias: HMAC-SHA1 de `crypto`, que es lo que todas las apps esperan (aunque SHA-1 esté
 * viejo para firmas, en HMAC sigue siendo seguro y es lo que el estándar y las apps usan).
 */

const STEP_SECONDS = 30;
const DIGITS = 6;
/** Tolerancia de reloj: acepta el código anterior y el siguiente (±30 s). */
const WINDOW = 1;

// ── Base32 (RFC 4648) ──────────────────────────────────────────────────────

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("base32 inválido");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// ── TOTP ───────────────────────────────────────────────────────────────────

/** 160 bits, como pide el RFC para HMAC-SHA1. */
export const generateTotpSecret = (): string => base32Encode(randomBytes(20));

/** Contador de 30 s desde 1970. */
export const stepAt = (ms: number): number => Math.floor(ms / 1000 / STEP_SECONDS);

export function totpCode(secretB32: string, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", base32Decode(secretB32)).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** DIGITS).padStart(DIGITS, "0");
}

/**
 * Devuelve el paso (contador) en el que el código es válido, o null. El que llama guarda ese paso
 * y rechaza pasos ya usados: así un código visto por encima del hombro no sirve dos veces.
 */
export function verifyTotp(secretB32: string, code: string, nowMs = Date.now()): number | null {
  const given = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(given)) return null;
  const now = stepAt(nowMs);
  let hit: number | null = null;
  for (let d = -WINDOW; d <= WINDOW; d++) {
    // Se recorren siempre las tres ventanas y se compara en tiempo constante.
    const expected = Buffer.from(totpCode(secretB32, now + d));
    if (timingSafeEqual(expected, Buffer.from(given)) && hit === null) hit = now + d;
  }
  return hit;
}

/** `otpauth://` que leen las apps (QR o botón "abrir en la app"). */
export function otpauthUri(args: { secret: string; account: string; issuer?: string }): string {
  const issuer = args.issuer ?? "Clavdia";
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(args.account)}`;
  return `otpauth://totp/${label}?secret=${args.secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

// ── Códigos de recuperación ────────────────────────────────────────────────

// Sin 0/O/1/I/L para que se puedan copiar a mano sin confundirse.
const RC_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const RECOVERY_CODE_COUNT = 10;

/** `ABCDE-FGHJK` (10 caracteres de 31 símbolos ≈ 49 bits: de un solo uso y con bloqueo por intentos). */
export function generateRecoveryCodes(n = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: n }, () => {
    const c = Array.from({ length: 10 }, () => RC_ALPHABET[randomInt(RC_ALPHABET.length)]).join("");
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
}

export const normalizeRecoveryCode = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const looksLikeRecoveryCode = (code: string): boolean => normalizeRecoveryCode(code).length === 10;

/** Alcanza un hash rápido: son aleatorios de alta entropía (no hay diccionario que atacar) y de un solo uso. */
export const hashRecoveryCode = (code: string): string =>
  createHash("sha256").update(`clavdia-recovery:${normalizeRecoveryCode(code)}`).digest("hex");

// ── Política ───────────────────────────────────────────────────────────────

/**
 * ¿Este rol TIENE que tener segundo factor? Por defecto, nadie: es opcional y cada persona lo activa
 * (o lo desactiva) desde Mi perfil. Un consultorio que lo quiera obligatorio para el equipo pone
 * `MFA_REQUIRED=on`. Quien lo tenga activado igual lo usa al entrar, sea obligatorio o no.
 */
export function mfaRequiredFor(role: string): boolean {
  if ((process.env.MFA_REQUIRED ?? "").toLowerCase() !== "on") return false;
  return role === "medico" || role === "recepcion";
}
