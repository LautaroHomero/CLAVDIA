import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Cifrado a nivel de campo (AES-256-GCM) para datos clínicos: aunque alguien
 * obtenga una copia de la base o un backup, notas, alergias y transcripciones
 * quedan ilegibles sin `DATA_ENCRYPTION_KEY`, que NO vive en la base.
 *
 * Formato guardado: `enc1:` + base64url(iv[12] | tag[16] | texto cifrado).
 * Lo que no empieza con `enc1:` se lee tal cual (datos anteriores al cifrado),
 * así se puede activar sin migrar todo de golpe; `npm run db:encrypt` rellena el resto.
 *
 * Generá la clave UNA vez por entorno y guardala en un gestor de secretos:
 *   openssl rand -base64 32
 * Si se pierde, los datos cifrados no se pueden recuperar.
 */
const PREFIX = "enc1:";
const IS_PROD = process.env.NODE_ENV === "production";

let warned = false;
function key(): Buffer | null {
  const raw = process.env.DATA_ENCRYPTION_KEY;
  if (raw) {
    const k = Buffer.from(raw, "base64");
    if (k.length !== 32) throw new Error("DATA_ENCRYPTION_KEY debe ser 32 bytes en base64 (openssl rand -base64 32).");
    return k;
  }
  if (IS_PROD) throw new Error("DATA_ENCRYPTION_KEY es obligatoria en producción (openssl rand -base64 32).");
  if (!warned) {
    warned = true;
    console.warn("[crypto] DATA_ENCRYPTION_KEY no está definida: los datos clínicos se guardan SIN cifrar (solo dev).");
  }
  return null;
}

export function isEncrypted(v: unknown): boolean {
  return typeof v === "string" && v.startsWith(PREFIX);
}

export function encryptField(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined) return null;
  if (isEncrypted(plain)) return plain;
  const k = key();
  if (!k) return plain;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url");
}

export function decryptField(stored: string | null | undefined): string | null {
  if (stored === null || stored === undefined) return null;
  if (!isEncrypted(stored)) return stored;
  const k = key();
  if (!k) throw new Error("Hay datos cifrados pero falta DATA_ENCRYPTION_KEY.");
  const buf = Buffer.from(stored.slice(PREFIX.length), "base64url");
  const d = createDecipheriv("aes-256-gcm", k, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
}
