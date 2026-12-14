import { audit } from "@/lib/audit";
import {
  activePinResetCode,
  bumpPinResetAttempts,
  consumePinResetCode,
  findLogin,
  updateUserPassword,
} from "@/lib/db/repo";
import { verifyPin } from "@/lib/auth/pin";
import { checkPassword, hashPassword } from "@/lib/auth/password";
import { hydrateActor } from "@/lib/auth/actor";
import { sessionSetCookie, signSession, type SessionClaims } from "@/lib/auth/session";

/**
 * Step 2 of password recovery: exchange the one-time code for a new password.
 * A patient is logged in straight away (they proved control of the registered
 * channel); staff are asked to sign in (they may need to pick an organization).
 */
const MAX_ATTEMPTS = 5;

export async function POST(req: Request) {
  const { email, dni, code, newPassword, newPin } = (await req.json().catch(() => ({}))) as {
    email?: string;
    dni?: string;
    code?: string;
    newPassword?: string;
    /** Apps viejas. */
    newPin?: string;
  };
  if (newPin && !newPassword) {
    return Response.json({ ok: false, error: "Actualizá la app: ahora se elige una contraseña, no un PIN." }, { status: 426 });
  }
  if ((!email?.trim() && !dni?.trim()) || !code?.trim() || !newPassword) {
    return Response.json({ ok: false, error: "Faltan datos." }, { status: 400 });
  }

  const user = await findLogin({ email: email?.trim(), dni: dni?.trim() });
  const active = user ? await activePinResetCode(user.id) : undefined;
  if (!user || !active) {
    return Response.json(
      { ok: false, error: "Código inválido o vencido. Pedí uno nuevo." },
      { status: 400 },
    );
  }

  if (active.attempts >= MAX_ATTEMPTS) {
    await consumePinResetCode(active.id);
    return Response.json(
      { ok: false, error: "Demasiados intentos. Pedí un código nuevo." },
      { status: 429 },
    );
  }

  if (!verifyPin(code.trim(), active.codeHash, active.codeSalt)) {
    const n = await bumpPinResetAttempts(active.id);
    if (n >= MAX_ATTEMPTS) await consumePinResetCode(active.id);
    return Response.json({ ok: false, error: "Código incorrecto." }, { status: 400 });
  }

  // La política se chequea después del código para no revelar nada de la cuenta, pero SIN quemar el código:
  // si la contraseña es débil la persona corrige y reintenta con el mismo.
  const policy = checkPassword(newPassword, { dni: user.dni, email: user.email, name: user.name, phone: user.phone });
  if (!policy.ok) return Response.json({ ok: false, error: policy.error }, { status: 400 });

  await updateUserPassword(user.id, await hashPassword(newPassword));
  await consumePinResetCode(active.id);
  await audit({ action: "auth.password_changed", userId: user.id, req });

  // Staff may belong to several orgs → let the normal login pick one.
  if (user.role !== "paciente") {
    return Response.json({
      ok: true,
      staff: true,
      message: "Contraseña actualizada. Iniciá sesión con tu DNI o email y tu contraseña nueva.",
    });
  }

  const claims: SessionClaims = { userId: user.id, role: "paciente", patientId: user.patientId };
  return Response.json(
    { ok: true, actor: await hydrateActor(claims) },
    { headers: { "Set-Cookie": sessionSetCookie(signSession(claims)) } },
  );
}
