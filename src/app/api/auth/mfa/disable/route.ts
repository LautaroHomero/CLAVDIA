import { audit } from "@/lib/audit";
import { mfaRequiredFor, verifyTotp } from "@/lib/auth/mfa";
import { staffFromSession } from "@/lib/auth/mfa-http";
import { clearFailures, lockedForSeconds, lockMessage, recordFailure } from "@/lib/auth/throttle";
import { claimTotpStep, disableTotp, getTotpState } from "@/lib/db/mfa-repo";

/**
 * Desactivar el segundo factor (es opcional). Pide un código actual de la app: así una sesión ajena
 * abierta en otra compu no puede apagarlo sin el teléfono. Si el consultorio lo hizo obligatorio
 * (`MFA_REQUIRED=on`), no se puede.
 */
export async function POST(req: Request) {
  const s = await staffFromSession(req);
  if ("error" in s) return s.error;
  if (!s.user.mfaEnabled) return Response.json({ ok: true });
  if (mfaRequiredFor(s.user.role)) {
    return Response.json({ ok: false, error: "En este consultorio la verificación en dos pasos es obligatoria." }, { status: 409 });
  }
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };

  const key = `mfa:disable:${s.user.id}`;
  const locked = await lockedForSeconds([key]);
  if (locked > 0) return Response.json({ ok: false, error: lockMessage(locked) }, { status: 429 });

  const state = await getTotpState(s.user.id);
  const step = state.secret && typeof code === "string" ? verifyTotp(state.secret, code) : null;
  if (step === null || !(await claimTotpStep(s.user.id, step))) {
    await recordFailure({ key, max: 5 });
    return Response.json({ ok: false, error: "Ese código no coincide o ya se usó. Esperá el siguiente." }, { status: 400 });
  }
  await clearFailures(key);
  await disableTotp(s.user.id);
  await audit({ action: "auth.mfa_disabled", userId: s.user.id, req });
  return Response.json({ ok: true });
}
