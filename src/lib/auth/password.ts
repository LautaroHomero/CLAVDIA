import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
export * from "./password-policy";

/**
 * Contraseñas de Clavdia. Se manejan fichas y documentación médica privada, así que:
 *  - Hash con scrypt (costo alto, asíncrono para no frenar al servidor) en un formato
 *    autodescriptivo `scrypt$logN$r$p$salt$hash`: se puede subir el costo más adelante sin migrar a nadie.
 *  - Política según NIST 800-63B: largo mínimo de 12 y se permiten frases con espacios; en vez de reglas
 *    de "una mayúscula y un símbolo", se rechazan las obvias (comunes, repetidas, con tu DNI/email/nombre).
 *  - Lo que no tenga este formato (los PIN de 4 dígitos de antes) NUNCA verifica.
 */

// OWASP: N=2^15, r=8, p=3 (~32 MiB y ~100 ms). La memoria máxima se sube para que Node no rechace los parámetros.
const LOG_N = 15;
const R = 8;
const P = 3;
const KEYLEN = 32;
const MAXMEM = 128 * 1024 * 1024;

const scrypt = (pw: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const opts: ScryptOptions = { N: n, r, p, maxmem: MAXMEM };
    scryptCb(pw.normalize("NFKC"), salt, KEYLEN, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 2 ** LOG_N, R, P);
  return `scrypt$${LOG_N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

const DUMMY_SALT = Buffer.alloc(16, 1);

/** `stored` vacío o en otro formato (un PIN viejo) → false, gastando igual el tiempo de un hash real. */
export async function verifyPassword(password: string, stored: string | undefined | null): Promise<boolean> {
  const parts = (stored ?? "").split("$");
  const valid = parts.length === 6 && parts[0] === "scrypt";
  const logN = valid ? Number(parts[1]) : LOG_N;
  const r = valid ? Number(parts[2]) : R;
  const p = valid ? Number(parts[3]) : P;
  // Parámetros fuera de rango (una fila manipulada) no deben poder agotar la memoria del servidor.
  if (!valid || !(logN >= 10 && logN <= 17) || !(r >= 1 && r <= 16) || !(p >= 1 && p <= 8)) {
    await scrypt(password, DUMMY_SALT, 2 ** LOG_N, R, P);
    return false;
  }
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  const got = await scrypt(password, salt, 2 ** logN, r, p);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** ¿Hay una contraseña usable guardada? (no cuenta un PIN viejo) */
export const hasPassword = (stored: string | undefined | null): boolean => (stored ?? "").startsWith("scrypt$");
