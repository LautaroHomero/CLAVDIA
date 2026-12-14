import { audit } from "@/lib/audit";
import { generateRecoveryCodes, hashRecoveryCode, verifyTotp } from "@/lib/auth/mfa";
import { staffFromSession } from "@/lib/auth/mfa-http";
import { clearFailures, lockedForSeconds, lockMessage, recordFailure } from "@/lib/auth/throttle";
import { claimTotpStep, getTotpState, replaceRecoveryCodes } from "@/lib/db/mfa-repo";

/** Códigos de recuperación nuevos (invalidan los anteriores). Pide un código actual de la app: no sirve uno de recuperación. */
export async function POST(req: Request) {
  const s = await staffFromSession(req);
  if ("error" in s) return s.error;
  if (!s.user.mfaEnabled) return Response.json({ ok: false, error: "Activá primero el segundo factor." }, { status: 409 });
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };

  const key = `mfa:codes:${s.user.id}`;
  const locked = await lockedForSeconds([key]);
  if (locked > 0) return Response.json({ ok: false, error: lockMessage(locked) }, { status: 429 });

  const state = await getTotpState(s.user.id);
  const step = state.secret && typeof code === "string" ? verifyTotp(state.secret, code) : null;
  if (step === null || !(await claimTotpStep(s.user.id, step))) {
    await recordFailure({ key, max: 5 });
    return Response.json({ ok: false, error: "Ese código no coincide o ya se usó. Esperá el siguiente." }, { status: 400 });
  }
  await clearFailures(key);
  const recoveryCodes = generateRecoveryCodes();
  await replaceRecoveryCodes(s.user.id, recoveryCodes.map(hashRecoveryCode));
  await audit({ action: "auth.mfa_codes_regenerated", userId: s.user.id, req });
  return Response.json({ ok: true, recoveryCodes });
}
