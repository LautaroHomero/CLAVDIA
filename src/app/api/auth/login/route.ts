import { audit } from "@/lib/audit";
import { getUserByDni, getUserByEmail, membershipsForUser } from "@/lib/db/repo";
import { PASSWORD_MAX, verifyPassword } from "@/lib/auth/password";
import { hashRecoveryCode, looksLikeRecoveryCode, mfaRequiredFor, verifyTotp } from "@/lib/auth/mfa";
import { claimTotpStep, consumeRecoveryCode, getTotpState } from "@/lib/db/mfa-repo";
import { hydrateActor } from "@/lib/auth/actor";
import { lastOrgFromRequest, lastOrgSetCookie, sessionSetCookie, signSession, type SessionClaims } from "@/lib/auth/session";
import { clearFailures, clientIp, lockedForSeconds, lockMessage, recordFailure } from "@/lib/auth/throttle";

const MAX_PER_ACCOUNT = 5;
const MAX_PER_IP = 20;

/** TOTP de la app (un código sirve una sola vez) o uno de recuperación (se gasta). */
async function secondFactorOk(userId: string, secret: string | null, code: string, req: Request): Promise<boolean> {
  if (looksLikeRecoveryCode(code)) {
    if (!(await consumeRecoveryCode(userId, hashRecoveryCode(code)))) return false;
    await audit({ action: "auth.mfa_recovery_used", userId, req });
    return true;
  }
  const step = secret ? verifyTotp(secret, code) : null;
  return step !== null && (await claimTotpStep(userId, step));
}

/**
 * Unified login: (email or DNI) + contraseña, en UN paso. Email works for every role; DNI resolves
 * to the patient portal login behind that ficha. Quien trabaja en más de un consultorio entra directo
 * al último que usó en este navegador (o al primero) y cambia desde el selector de adentro: no se le
 * pregunta en el login. El segundo factor solo aparece si la persona lo activó (ver `mfaRequiredFor`).
 *
 * `client: "mobile"` (app nativa): en vez de cookie devuelve `token` en el cuerpo,
 * que la app guarda en el llavero del teléfono y manda como `Authorization: Bearer`.
 */
export async function POST(req: Request) {
  const { identifier, email, dni, password, pin, organizationId, client, code } = (await req.json().catch(() => ({}))) as {
    identifier?: string;
    email?: string;
    dni?: string;
    password?: string;
    /** Apps viejas: mandaban un PIN. Ya no se acepta. */
    pin?: string;
    /** Segundo factor: código de 6 dígitos de la app, o uno de recuperación. */
    code?: string;
    organizationId?: string;
    client?: string;
  };
  const mobile = client === "mobile";

  const raw = (identifier ?? email ?? dni ?? "").trim();
  if (pin && !password) {
    return Response.json(
      { ok: false, error: "Ahora se entra con contraseña. Actualizá la app o tocá «Olvidé mi contraseña» para crear la tuya." },
      { status: 426 },
    );
  }
  if (!raw || !password) {
    return Response.json({ ok: false, error: "Ingresá tu email o DNI y tu contraseña." }, { status: 400 });
  }
  // Tope de largo ANTES de hashear: una "contraseña" de 10 MB no debe poder ocupar al servidor.
  if (password.length > PASSWORD_MAX) {
    return Response.json({ ok: false, error: "Datos o contraseña incorrectos." }, { status: 401 });
  }

  const idKey = `login:id:${raw.toLowerCase().replace(/[.\s]/g, "")}`;
  const ipKey = `login:ip:${clientIp(req)}`;

  // Bloqueado: ni siquiera miramos la contraseña (una correcta tampoco entra).
  const locked = await lockedForSeconds([idKey, ipKey]);
  if (locked > 0) {
    await audit({ action: "auth.login_locked", detail: idKey, req });
    return Response.json(
      { ok: false, error: lockMessage(locked) },
      { status: 429, headers: { "Retry-After": String(locked) } },
    );
  }

  const user = raw.includes("@") ? await getUserByEmail(raw) : await getUserByDni(raw);
  // Sin cuenta o sin contraseña (p. ej. quien tenía PIN) verifyPassword igual gasta el tiempo de un hash real,
  // así la respuesta no delata qué DNI/emails están registrados.
  const passwordOk = await verifyPassword(password, user?.passwordHash);
  if (!user || !passwordOk) {
    await audit({ action: "auth.login_failed", userId: user?.id, detail: idKey, req });
    await Promise.all([
      recordFailure({ key: idKey, max: MAX_PER_ACCOUNT }),
      recordFailure({ key: ipKey, max: MAX_PER_IP }),
    ]);
    return Response.json({ ok: false, error: "Datos o contraseña incorrectos. Si antes entrabas con PIN, tocá «Olvidé mi contraseña» para crear la tuya." }, { status: 401 });
  }
  const claims: SessionClaims = { userId: user.id, role: user.role, patientId: user.patientId };
  if (mobile) claims.client = "mobile";

  if (user.role !== "paciente") {
    const mems = await membershipsForUser(user.id);
    if (mems.length === 0) {
      return Response.json(
        { ok: false, error: "Ese usuario no está en ninguna organización." },
        { status: 403 },
      );
    }
    const remembered = lastOrgFromRequest(req);
    const chosen = organizationId
      ? mems.find((m) => m.organizationId === organizationId)
      : (mems.find((m) => m.organizationId === remembered) ?? mems[0]);
    if (!chosen) {
      return Response.json(
        { ok: false, error: "Ese usuario no trabaja en el consultorio elegido." },
        { status: 403 },
      );
    }
    claims.activeOrgId = chosen.organizationId;
    claims.role = chosen.role;
  }

  // Segundo factor (equipo). Va DESPUÉS de elegir consultorio: así el código, que sirve una sola vez, no se
  // gasta en un paso intermedio.
  if (user.role !== "paciente") {
    const totp = await getTotpState(user.id);
    if (totp.enabled) {
      if (!code?.trim()) return Response.json({ ok: true, mfaRequired: true });
      if (!(await secondFactorOk(user.id, totp.secret, code.trim(), req))) {
        await audit({ action: "auth.mfa_failed", userId: user.id, detail: idKey, req });
        await Promise.all([
          recordFailure({ key: idKey, max: MAX_PER_ACCOUNT }),
          recordFailure({ key: ipKey, max: MAX_PER_IP }),
        ]);
        return Response.json(
          { ok: false, mfaRequired: true, error: "Código incorrecto o ya usado. Probá con el siguiente que muestra tu app, o con un código de recuperación." },
          { status: 401 },
        );
      }
    } else if (mfaRequiredFor(user.role)) {
      if (mobile) {
        return Response.json(
          { ok: false, error: "Tu cuenta necesita el segundo factor. Activalo una vez entrando desde la web y después volvé a la app." },
          { status: 403 },
        );
      }
      // Sesión que no abre nada (ver `hydrateActor`) hasta que active el segundo factor.
      return Response.json(
        { ok: true, mfaSetupRequired: true },
        { headers: { "Set-Cookie": sessionSetCookie(signSession(claims)) } },
      );
    }
  }

  // Recién acá la persona probó TODO lo que se le pide: se borran los fallos y queda el ingreso. Hacerlo antes
  // (con solo la contraseña) reiniciaría el contador en cada intento y dejaría adivinar el código sin límite.
  await clearFailures(idKey);
  await audit({ action: "auth.login_ok", userId: user.id, detail: mobile ? "mobile" : undefined, req });

  // La sesión recién emitida no está revocada: `iat` va ahora (signSession lo fija igual) para que
  // `sessions_valid_after` de un cambio de contraseña anterior no deje `actor` en null en la respuesta.
  const actor = await hydrateActor({ ...claims, iat: Date.now() });
  const token = signSession(claims);
  if (mobile) return Response.json({ ok: true, actor, token });
  const headers = new Headers({ "Set-Cookie": sessionSetCookie(token) });
  if (claims.activeOrgId) headers.append("Set-Cookie", lastOrgSetCookie(claims.activeOrgId));
  return Response.json({ ok: true, actor }, { headers });
}
