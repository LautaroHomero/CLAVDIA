import { audit } from "@/lib/audit";
import { getUserByDni, getUserByEmail, membershipsForUser } from "@/lib/db/repo";
import { verifyPin } from "@/lib/auth/pin";
import { hydrateActor } from "@/lib/auth/actor";
import { sessionSetCookie, signSession, type SessionClaims } from "@/lib/auth/session";
import { clearFailures, clientIp, lockedForSeconds, lockMessage, recordFailure } from "@/lib/auth/throttle";

// Hash de relleno: si la cuenta no existe igual gastamos el mismo tiempo de scrypt,
// así la respuesta no delata qué DNI/emails están registrados.
const DUMMY = { hash: "0".repeat(64), salt: "0".repeat(32) };
const MAX_PER_ACCOUNT = 5;
const MAX_PER_IP = 20;

/**
 * Unified login: (email or DNI) + PIN. Email works for every role; DNI resolves
 * to the patient portal login behind that ficha. Staff with more than one
 * organization and no `organizationId` get `{ needsOrg: true, organizations }`
 * so the client can ask which one to enter.
 *
 * `client: "mobile"` (app nativa): en vez de cookie devuelve `token` en el cuerpo,
 * que la app guarda en el llavero del teléfono y manda como `Authorization: Bearer`.
 */
export async function POST(req: Request) {
  const { identifier, email, dni, pin, organizationId, client } = (await req.json()) as {
    identifier?: string;
    email?: string;
    dni?: string;
    pin?: string;
    organizationId?: string;
    client?: string;
  };
  const mobile = client === "mobile";

  const raw = (identifier ?? email ?? dni ?? "").trim();
  if (!raw || !pin) {
    return Response.json({ ok: false, error: "Ingresá tu email o DNI y tu PIN." }, { status: 400 });
  }

  const idKey = `login:id:${raw.toLowerCase().replace(/[.\s]/g, "")}`;
  const ipKey = `login:ip:${clientIp(req)}`;

  // Bloqueado: ni siquiera miramos el PIN (un PIN correcto tampoco entra).
  const locked = await lockedForSeconds([idKey, ipKey]);
  if (locked > 0) {
    await audit({ action: "auth.login_locked", detail: idKey, req });
    return Response.json(
      { ok: false, error: lockMessage(locked) },
      { status: 429, headers: { "Retry-After": String(locked) } },
    );
  }

  const user = raw.includes("@") ? await getUserByEmail(raw) : await getUserByDni(raw);
  const pinOk = verifyPin(pin, user?.pinHash || DUMMY.hash, user?.pinSalt || DUMMY.salt);
  if (!user || !user.pinHash || !pinOk) {
    await audit({ action: "auth.login_failed", userId: user?.id, detail: idKey, req });
    await Promise.all([
      recordFailure({ key: idKey, max: MAX_PER_ACCOUNT }),
      recordFailure({ key: ipKey, max: MAX_PER_IP }),
    ]);
    return Response.json({ ok: false, error: "Datos o PIN incorrectos." }, { status: 401 });
  }
  await clearFailures(idKey);
  await audit({ action: "auth.login_ok", userId: user.id, detail: mobile ? "mobile" : undefined, req });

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
    if (mems.length > 1 && !organizationId) {
      return Response.json({
        ok: true,
        needsOrg: true,
        organizations: mems.map((m) => ({ id: m.organizationId, name: m.organizationName, role: m.role })),
      });
    }
    const chosen = organizationId
      ? mems.find((m) => m.organizationId === organizationId)
      : mems[0];
    if (!chosen) {
      return Response.json(
        { ok: false, error: "Ese usuario no trabaja en el consultorio elegido." },
        { status: 403 },
      );
    }
    claims.activeOrgId = chosen.organizationId;
    claims.role = chosen.role;
  }

  // La sesión recién emitida no está revocada: `iat` va ahora (signSession lo fija igual) para que
  // `sessions_valid_after` de un cambio de PIN anterior no deje `actor` en null en la respuesta.
  const actor = await hydrateActor({ ...claims, iat: Date.now() });
  const token = signSession(claims);
  if (mobile) return Response.json({ ok: true, actor, token });
  return Response.json({ ok: true, actor }, { headers: { "Set-Cookie": sessionSetCookie(token) } });
}
