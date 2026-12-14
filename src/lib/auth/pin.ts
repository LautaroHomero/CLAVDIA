import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Hash de los CÓDIGOS de un solo uso (6 dígitos, vencen en 10 min y tienen 5 intentos). Ya NO se usa para
 * credenciales de acceso: esas son contraseñas, en `password.ts`.
 */
export function hashPin(pin: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 32).toString("hex");
  return { hash, salt };
}

export function verifyPin(pin: string, hash: string, salt: string): boolean {
  const attempt = scryptSync(pin, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return attempt.length === expected.length && timingSafeEqual(attempt, expected);
}
