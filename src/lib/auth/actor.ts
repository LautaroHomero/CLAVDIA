import { getUser, membershipsForUser, patientOrgs } from "@/lib/db/repo";
import type { Actor, Provider } from "@/lib/domain/types";
import { mfaRequiredFor } from "./mfa";
import { claimsFromRequest, type SessionClaims } from "./session";

/** Turns the signed session claims into the full Actor (memberships, org names…). */
export async function hydrateActor(claims: SessionClaims | null): Promise<Actor | null> {
  if (!claims) return null;
  // Usuario y membresías en paralelo (un viaje a la base en vez de dos seguidos). Un paciente no tiene membresías.
  const [user, preMems] = await Promise.all([
    getUser(claims.userId),
    claims.role === "paciente" ? Promise.resolve(null) : membershipsForUser(claims.userId),
  ]);
  if (!user) return null;
  // Sesión revocada (cambio de contraseña / cierre global). Cookies viejas sin `iat` también caen.
  if (user.sessionsValidAfter && (claims.iat ?? 0) < user.sessionsValidAfter) return null;

  // Equipo sin segundo factor: sesión sin valor. Alcanza con que la contraseña sola ya no abra nada;
  // quien tenga una cookie de antes tiene que volver a entrar y activarlo. Los pasos de activación
  // (/api/auth/mfa/*) leen la cookie directamente, no pasan por acá.
  if (user.role !== "paciente" && !user.mfaEnabled && mfaRequiredFor(user.role)) return null;

  if (user.role === "paciente") {
    if (!user.patientId) return null;
    return {
      userId: user.id,
      name: user.name,
      role: "paciente",
      patientId: user.patientId,
      orgs: await patientOrgs(user.patientId),
    };
  }

  const mems = preMems ?? (await membershipsForUser(user.id));
  if (mems.length === 0) return null;
  const active = mems.find((m) => m.organizationId === claims.activeOrgId) ?? mems[0];
  return {
    userId: user.id,
    name: user.name,
    role: active.role,
    activeOrg: {
      id: active.organizationId,
      name: active.organizationName,
      role: active.role,
      providerId: active.providerId,
      specialty: active.specialty,
      canAdmin: active.canAdmin,
    },
    orgs: mems.map((m) => ({ id: m.organizationId, name: m.organizationName, role: m.role, canAdmin: m.canAdmin })),
  };
}

export function actorFromRequest(req: Request): Promise<Actor | null> {
  return hydrateActor(claimsFromRequest(req));
}

/**
 * Puede editar el horario de trabajo de `provider`: el propio médico sobre su agenda, y
 * recepción o un admin del consultorio sobre la de cualquiera del equipo. Cargar horarios es
 * tarea de recepción: no hace falta ser admin (eso queda para altas y bajas del equipo).
 */
export function canEditProviderSchedule(actor: Actor, provider: Provider): boolean {
  if (!actor.activeOrg || provider.organizationId !== actor.activeOrg.id) return false;
  const isSelf = actor.role === "medico" && actor.activeOrg.providerId === provider.id;
  return isSelf || actor.role === "recepcion" || actor.activeOrg.canAdmin;
}
