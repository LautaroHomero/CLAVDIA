import {
  addMembership,
  createOrganization,
  createProfessional,
  createUser,
  discardNewOrganization,
  getUserByDni,
  listOrganizations,
  organizationNameTaken,
  setOrgAdmin,
  userEmailTaken,
} from "@/lib/db/repo";
import { checkPassword, hashPassword } from "@/lib/auth/password";
import { mfaRequiredFor } from "@/lib/auth/mfa";
import { hydrateActor } from "@/lib/auth/actor";
import { sessionSetCookie, signSession, type SessionClaims } from "@/lib/auth/session";
import type { StaffRole } from "@/lib/domain/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Public list of organizations (for the patient's "elegí dónde atenderte"). */
export async function GET() {
  const orgs = await listOrganizations();
  return Response.json({
    organizations: orgs.map((o) => ({
      id: o.id,
      name: o.name,
      address: o.address,
      city: o.city,
    })),
  });
}

/**
 * Self-serve organization onboarding. Creates the org + its founding user and
 * logs them in. The founder picks their own role:
 *  - `recepcion`: a secretaría administrativa account.
 *  - `medico`: a professional account (with agenda) that ALSO keeps admin rights,
 *    so a one-person practice can still onboard more professionals.
 */
export async function POST(req: Request) {
  const body = (await req.json()) as {
    orgName?: string;
    address?: string;
    city?: string;
    phone?: string;
    hours?: string;
    founderName?: string;
    founderEmail?: string;
    founderDni?: string;
    founderPhone?: string;
    founderRole?: "recepcion" | "medico";
    specialty?: string;
    roomLabel?: string;
    password?: string;
  };

  const orgName = body.orgName?.trim();
  const founderName = body.founderName?.trim();
  const founderEmail = body.founderEmail?.trim().toLowerCase();
  const founderDni = body.founderDni?.trim();
  const founderPhone = body.founderPhone?.trim();
  const founderRole: StaffRole = body.founderRole === "medico" ? "medico" : "recepcion";
  const password = body.password;

  if (!orgName || !founderName || !founderEmail || !founderDni || !founderPhone || !password) {
    return Response.json(
      { ok: false, error: "Completá el consultorio, tu nombre, DNI, email, teléfono y una contraseña." },
      { status: 400 },
    );
  }
  if (!EMAIL_RE.test(founderEmail)) {
    return Response.json({ ok: false, error: "El email no parece válido." }, { status: 400 });
  }
  if (founderPhone.replace(/\D/g, "").length < 8) {
    return Response.json({ ok: false, error: "El teléfono no parece válido." }, { status: 400 });
  }
  const policy = checkPassword(password, { dni: founderDni, email: founderEmail, name: founderName, phone: founderPhone });
  if (!policy.ok) return Response.json({ ok: false, error: policy.error }, { status: 400 });
  if (founderRole === "medico" && !body.specialty?.trim()) {
    return Response.json(
      { ok: false, error: "Indicá tu especialidad o profesión." },
      { status: 400 },
    );
  }
  if (await organizationNameTaken(orgName)) {
    return Response.json({ ok: false, error: "Ya existe una organización con ese nombre." }, { status: 409 });
  }
  // El DNI identifica a la persona: si ya tiene cuenta, el alta no puede crear otra ni
  // "adoptar" la existente (eso emitiría una sesión con la cuenta de otra persona).
  if (await getUserByDni(founderDni)) {
    return Response.json(
      { ok: false, error: "Ya hay una cuenta con ese DNI. Iniciá sesión con ella o recuperá tu contraseña." },
      { status: 409 },
    );
  }
  if (await userEmailTaken(founderEmail)) {
    return Response.json(
      { ok: false, error: "Ya hay una cuenta con ese email. Iniciá sesión." },
      { status: 409 },
    );
  }

  const org = await createOrganization({
    name: orgName,
    address: body.address,
    city: body.city,
    phone: body.phone,
    hours: body.hours,
  });
  const passwordHash = await hashPassword(password);

  let userId: string;
  try {
    if (founderRole === "medico") {
      const res = await createProfessional({
        organizationId: org.id,
        name: founderName,
        email: founderEmail,
        dni: founderDni,
        phone: founderPhone,
        specialty: body.specialty!.trim(),
        roomLabel: body.roomLabel?.trim() || "Consultorio 1",
        passwordHash,
        canAdmin: true, // founder keeps admin rights even as a professional
      });
      userId = res.userId;
    } else {
      const user = await createUser({
        name: founderName,
        email: founderEmail,
        role: "recepcion",
        passwordHash,
        dni: founderDni,
        phone: founderPhone,
      });
      await addMembership({ userId: user.id, organizationId: org.id, role: "recepcion", canAdmin: true });
      userId = user.id;
    }

    // Quien crea el consultorio es su admin por defecto (ver setOrgAdmin).
    await setOrgAdmin(org.id, userId, true);
  } catch (err) {
    // Si falla la cuenta del fundador, no queda un consultorio huérfano con el nombre "tomado".
    await discardNewOrganization(org.id).catch(() => {});
    const dup = (err as { code?: string }).code === "23505";
    const identity = /DNI|email|cuenta/i.test((err as Error).message);
    if (!dup && !identity) console.error("[onboarding] no se pudo crear el fundador:", err);
    return Response.json(
      {
        ok: false,
        error: dup
          ? "Ya hay una cuenta con ese DNI o email. Iniciá sesión."
          : identity
            ? (err as Error).message
            : "No se pudo crear el consultorio. Probá de nuevo.",
      },
      { status: dup || identity ? 409 : 500 },
    );
  }

  const claims: SessionClaims = { userId, role: founderRole, activeOrgId: org.id };
  // Quien funda el consultorio es del equipo: antes de usar nada activa el segundo factor.
  return Response.json(
    {
      ok: true,
      actor: await hydrateActor(claims),
      organization: { id: org.id, name: org.name },
      ...(mfaRequiredFor(founderRole) ? { mfaSetupRequired: true } : {}),
    },
    { headers: { "Set-Cookie": sessionSetCookie(signSession(claims)) } },
  );
}
