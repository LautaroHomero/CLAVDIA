import { generateTotpSecret, otpauthUri } from "@/lib/auth/mfa";
import { staffFromSession } from "@/lib/auth/mfa-http";
import { beginTotpEnrollment } from "@/lib/db/mfa-repo";

/**
 * Paso 1 de activar el segundo factor: genera un secreto nuevo (todavía NO activo) y devuelve lo que
 * necesita la app autenticadora. El secreto se usa una vez para armar el QR; después se guarda cifrado.
 * Repetirlo antes de confirmar reemplaza el secreto anterior (queda activo solo el que se confirme).
 */
export async function POST(req: Request) {
  const s = await staffFromSession(req);
  if ("error" in s) return s.error;
  if (s.user.mfaEnabled) {
    return Response.json({ ok: false, error: "El segundo factor ya está activado en tu cuenta." }, { status: 409 });
  }
  const secret = generateTotpSecret();
  if (!(await beginTotpEnrollment(s.user.id, secret))) {
    return Response.json({ ok: false, error: "El segundo factor ya está activado en tu cuenta." }, { status: 409 });
  }
  const account = s.user.email || s.user.dni || s.user.name;
  return Response.json({ ok: true, secret, uri: otpauthUri({ secret, account }) });
}
