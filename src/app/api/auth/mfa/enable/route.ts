import { audit } from "@/lib/audit";
import { generateRecoveryCodes, hashRecoveryCode, verifyTotp } from "@/lib/auth/mfa";
import { staffFromSession } from "@/lib/auth/mfa-http";
import { clearFailures, lockedForSeconds, lockMessage, recordFailure } from "@/lib/auth/throttle";
import { enableTotp, getTotpState } from "@/lib/db/mfa-repo";
import { getNotifier } from "@/lib/notify";

/**
 * Paso 2: la persona escribe el código que ve en su app. Si coincide, el segundo factor queda activo y
 * se muestran, UNA sola vez, los códigos de recuperación (después solo se guarda su hash).
 */
export async function POST(req: Request) {
  const s = await staffFromSession(req);
  if ("error" in s) return s.error;
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };

  const key = `mfa:enable:${s.user.id}`;
  const locked = await lockedForSeconds([key]);
  if (locked > 0) return Response.json({ ok: false, error: lockMessage(locked) }, { status: 429 });

  const state = await getTotpState(s.user.id);
  if (state.enabled) return Response.json({ ok: false, error: "El segundo factor ya está activado." }, { status: 409 });
  if (!state.secret) return Response.json({ ok: false, error: "Empezá de nuevo la activación." }, { status: 400 });

  const step = typeof code === "string" ? verifyTotp(state.secret, code) : null;
  if (step === null) {
    await recordFailure({ key, max: 5 });
    return Response.json({ ok: false, error: "Ese código no coincide. Revisá la hora de tu teléfono y probá con el siguiente." }, { status: 400 });
  }

  const recoveryCodes = generateRecoveryCodes();
  if (!(await enableTotp(s.user.id, step, recoveryCodes.map(hashRecoveryCode)))) {
    return Response.json({ ok: false, error: "El segundo factor ya está activado." }, { status: 409 });
  }
  await clearFailures(key);
  await audit({ action: "auth.mfa_enabled", userId: s.user.id, req });

  // Aviso al email de la cuenta: si alguien con la contraseña lo activó sin que la persona lo supiera, se entera.
  if (s.user.email) {
    void getNotifier()
      .send({
        channel: "email",
        to: s.user.email,
        subject: "Se activó el segundo factor en tu cuenta",
        body: "Se activó el segundo factor (app autenticadora) en tu cuenta de Clavdia. Si no fuiste vos, avisale ya a la administración de tu consultorio.",
      })
      .catch(() => {});
  }
  return Response.json({ ok: true, recoveryCodes });
}
