import { staffFromSession } from "@/lib/auth/mfa-http";
import { mfaRequiredFor } from "@/lib/auth/mfa";
import { recoveryCodesLeft } from "@/lib/db/mfa-repo";

/** Estado del segundo factor de quien está logueado (para la pantalla de Mi perfil). */
export async function GET(req: Request) {
  const s = await staffFromSession(req);
  if ("error" in s) return s.error;
  return Response.json({
    ok: true,
    enabled: Boolean(s.user.mfaEnabled),
    required: mfaRequiredFor(s.user.role),
    recoveryCodesLeft: s.user.mfaEnabled ? await recoveryCodesLeft(s.user.id) : 0,
  });
}
