import { createHmac, timingSafeEqual } from "node:crypto";
import type { Role } from "@/lib/domain/types";

export const SESSION_COOKIE = "clinic_session";
const MAX_AGE_SECONDS = 60 * 60 * 12; // 12h
/** La app móvil no puede pedir la contraseña cada 12 h; se revoca igual con `sessions_valid_after`. */
const MOBILE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 días

/** What actually lives in the signed cookie — the full Actor is rehydrated per request. */
export interface SessionClaims {
  userId: string;
  role: Role;
  patientId?: string;
  /** For staff: the organization chosen at login. */
  activeOrgId?: string;
  /** Cuándo se emitió la cookie (ms). Si es anterior a `sessions_valid_after` del usuario, se rechaza. */
  iat?: number;
  /** Sesión emitida para la app móvil (token Bearer, vida más larga). */
  client?: "mobile";
}

const DEV_FALLBACK_SECRET = "dev-only-insecure-secret-change-me";
const IS_PROD = process.env.NODE_ENV === "production";

/**
 * HMAC key for the session cookie. In production it MUST be an explicit random
 * string of at least 32 chars: an unset (or too-short, or left-at-the-default)
 * secret lets anyone forge a session cookie and impersonate any role/org, so we
 * fail hard at boot instead of silently running on a known key.
 */
/** La misma clave, para otros tokens firmados (links de acción por email). */
export const authSecret = (): string => secret();

function secret(): string {
  const s = process.env.AUTH_SECRET;
  const usable = !!s && s.length >= 32 && s !== DEV_FALLBACK_SECRET;
  if (usable) return s;
  if (IS_PROD) {
    throw new Error(
      "AUTH_SECRET is required in production: set it to a random string of at least 32 characters " +
        "(e.g. `openssl rand -base64 48`).",
    );
  }
  return s || DEV_FALLBACK_SECRET;
}
const b64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

export function signSession(claims: SessionClaims): string {
  const body = b64url(JSON.stringify({ ...claims, iat: Date.now() }));
  const sig = b64url(createHmac("sha256", secret()).update(body).digest());
  return `${body}.${sig}`;
}

export function verifySession(token: string | undefined | null): SessionClaims | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;

  const expected = b64url(createHmac("sha256", secret()).update(body).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionClaims & {
      iat: number;
    };
    const maxAge = parsed.client === "mobile" ? MOBILE_MAX_AGE_SECONDS : MAX_AGE_SECONDS;
    if (!parsed.iat || Date.now() - parsed.iat > maxAge * 1000) return null;
    return {
      userId: parsed.userId,
      role: parsed.role,
      patientId: parsed.patientId,
      activeOrgId: parsed.activeOrgId,
      iat: parsed.iat,
      client: parsed.client === "mobile" ? "mobile" : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * La app móvil manda `Authorization: Bearer <token>`; la web, la cookie HttpOnly.
 * Mismo formato y misma firma: el resto del servidor no distingue de dónde vino.
 */
export function claimsFromRequest(req: Request): SessionClaims | null {
  const auth = req.headers.get("authorization") ?? "";
  if (auth.startsWith("Bearer ")) return verifySession(auth.slice(7).trim());
  const cookie = req.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return verifySession(match?.[1] ? decodeURIComponent(match[1]) : null);
}

/** `Secure` only in production so local dev over plain http still works. */
const SECURE = IS_PROD ? "; Secure" : "";

export function sessionSetCookie(token: string): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${SECURE}; Max-Age=${MAX_AGE_SECONDS}`;
}

export function sessionClearCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax${SECURE}; Max-Age=0`;
}

/**
 * Último consultorio en el que trabajó esta persona en este navegador. Solo un id (no abre nada por sí
 * solo: el login igual verifica que la persona sea miembro). Sirve para entrar directo al de siempre
 * en vez de preguntar "¿a qué consultorio?" cada vez; se cambia adentro con el selector.
 */
const LAST_ORG_COOKIE = "klv_last_org";
const LAST_ORG_MAX_AGE = 60 * 60 * 24 * 365;

export function lastOrgSetCookie(organizationId: string): string {
  return `${LAST_ORG_COOKIE}=${encodeURIComponent(organizationId)}; Path=/; HttpOnly; SameSite=Lax${SECURE}; Max-Age=${LAST_ORG_MAX_AGE}`;
}

export function lastOrgFromRequest(req: Request): string | null {
  const cookie = req.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${LAST_ORG_COOKIE}=([^;]+)`));
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}
