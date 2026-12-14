// Mi perfil, datos del consultorio y alta de un consultorio más para quien ya tiene cuenta.
// La autorización vive acá: los endpoints solo traducen el resultado a HTTP.

import { PASSWORD_MAX, verifyPassword } from "@/lib/auth/password";
import { clearFailures, lockedForSeconds, lockMessage, recordFailure } from "@/lib/auth/throttle";
import {
  addMembership,
  createOrganization,
  createProfessional,
  discardNewOrganization,
  getOrganization,
  getUser,
  getUserByEmail,
  listProviders,
  organizationNameTaken,
  setOrgAdmin,
  updateOrganization,
  updateStaffProfile,
} from "@/lib/db/repo";
import type { Actor, StaffRole } from "./types";

export type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string; status: number };

const fail = (status: number, error: string) => ({ ok: false as const, status, error });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v: unknown, max = 160) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const norm = (s: string) => s.trim().toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
const staffOrg = (actor: Actor) => (actor.role === "paciente" ? undefined : actor.activeOrg);

export interface OrgProfile {
  name: string;
  address: string;
  city: string;
  phone: string;
  hours: string;
}

export async function getOrgProfile(actor: Actor): Promise<Result<{ organization: OrgProfile; canEdit: boolean }>> {
  const org = staffOrg(actor);
  if (!org) return fail(403, "Solo para el equipo.");
  const o = await getOrganization(org.id);
  if (!o) return fail(404, "Consultorio no encontrado.");
  const { name, address, city, phone, hours } = o;
  return { ok: true, organization: { name, address, city, phone, hours }, canEdit: org.canAdmin };
}

/** Cambia los datos del consultorio activo. Solo quien administra. */
export async function updateOrgProfile(actor: Actor, input: Partial<OrgProfile>): Promise<Result> {
  const org = staffOrg(actor);
  if (!org) return fail(403, "Solo para el equipo.");
  if (!org.canAdmin) return fail(403, "Solo un administrador puede cambiar los datos del consultorio.");
  const data = {
    name: clean(input.name, 80),
    address: clean(input.address),
    city: clean(input.city, 80),
    phone: clean(input.phone, 40),
    hours: clean(input.hours),
  };
  if (!data.name) return fail(400, "El consultorio necesita un nombre.");
  if (await organizationNameTaken(data.name, org.id)) return fail(409, "Ya existe un consultorio con ese nombre.");
  await updateOrganization(org.id, data);
  return { ok: true };
}

export interface StaffProfile {
  name: string;
  email: string;
  phone: string;
  dni: string;
  specialty: string | null;
}

export async function getStaffProfile(actor: Actor): Promise<Result<{ profile: StaffProfile }>> {
  const org = staffOrg(actor);
  if (!org) return fail(403, "Solo para el equipo.");
  const user = await getUser(actor.userId);
  if (!user) return fail(404, "Cuenta no encontrada.");
  const { name, email, phone, dni } = user;
  return { ok: true, profile: { name, email, phone, dni, specialty: org.providerId ? (org.specialty ?? "") : null } };
}

/**
 * Cada persona edita solo lo suyo. El email y el teléfono son los canales de recuperación de la contraseña:
 * cambiarlos pide la contraseña actual (con el mismo bloqueo por intentos que el login), para que una
 * sesión abierta ajena no alcance para quedarse con la cuenta.
 */
export async function updateOwnProfile(
  actor: Actor,
  input: { name?: string; email?: string; phone?: string; specialty?: string; password?: string },
): Promise<Result<{ contactChanged: boolean }>> {
  const org = staffOrg(actor);
  if (!org) return fail(403, "Solo para el equipo.");
  const user = await getUser(actor.userId);
  if (!user) return fail(404, "Cuenta no encontrada.");

  const name = clean(input.name, 80);
  const email = clean(input.email).toLowerCase();
  const phone = clean(input.phone, 40);
  const specialty = clean(input.specialty, 80);
  if (!name) return fail(400, "Falta tu nombre.");
  if (!EMAIL_RE.test(email)) return fail(400, "El email no parece válido.");
  if (phone && phone.replace(/\D/g, "").length < 8) return fail(400, "El teléfono no parece válido.");
  if (org.providerId && !specialty) return fail(400, "Indicá tu especialidad.");

  const emailChanged = email !== user.email.trim().toLowerCase();
  const contactChanged = emailChanged || phone !== user.phone.trim();
  if (contactChanged) {
    const key = `profile:password:${actor.userId}`;
    const locked = await lockedForSeconds([key]);
    if (locked > 0) return fail(429, lockMessage(locked));
    const withPassword = user.email ? await getUserByEmail(user.email) : undefined;
    const password = typeof input.password === "string" ? input.password.slice(0, PASSWORD_MAX + 1) : "";
    if (!password) return fail(400, "Para cambiar el email o el teléfono, escribí tu contraseña actual.");
    if (!withPassword || withPassword.id !== user.id || !(await verifyPassword(password, withPassword.passwordHash))) {
      await recordFailure({ key, max: 5 });
      return fail(403, "La contraseña no es correcta.");
    }
    await clearFailures(key);
  }
  if (emailChanged) {
    const other = await getUserByEmail(email);
    if (other && other.id !== user.id) return fail(409, "Ya hay una cuenta con ese email.");
  }
  if (org.providerId && norm(name) !== norm(user.name)) {
    const taken = (await listProviders(org.id)).some((p) => p.id !== org.providerId && norm(p.name) === norm(name));
    if (taken) return fail(409, "Ya hay un profesional con ese nombre en el consultorio.");
  }

  await updateStaffProfile(user.id, { name, email, phone, providerId: org.providerId, specialty });
  return { ok: true, contactChanged };
}

/**
 * Un consultorio más para alguien que ya tiene cuenta en el equipo: queda como administrador/a, con
 * el mismo rol que tiene hoy (si atiende, con agenda propia).
 */
export async function createOwnOrganization(
  actor: Actor,
  input: { name?: string; address?: string; city?: string; phone?: string },
): Promise<Result<{ organizationId: string; role: StaffRole }>> {
  const current = staffOrg(actor);
  if (!current) return fail(403, "Solo para el equipo.");
  const user = await getUser(actor.userId);
  if (!user) return fail(404, "Cuenta no encontrada.");
  const name = clean(input.name, 80);
  if (!name) return fail(400, "El consultorio necesita un nombre.");
  if (await organizationNameTaken(name)) return fail(409, "Ya existe un consultorio con ese nombre.");

  const role: StaffRole = current.providerId ? "medico" : "recepcion";
  if (role === "medico" && !user.dni) return fail(400, "Tu cuenta no tiene DNI cargado; no se puede abrir la agenda.");
  const org = await createOrganization({
    name,
    address: clean(input.address),
    city: clean(input.city, 80),
    phone: clean(input.phone, 40),
  });
  try {
    if (role === "medico") {
      const res = await createProfessional({
        organizationId: org.id,
        name: user.name,
        email: user.email,
        dni: user.dni,
        phone: user.phone,
        specialty: current.specialty || "Medicina general",
        roomLabel: "Consultorio 1",
        canAdmin: true,
      });
      if (res.userId !== user.id) throw new Error("La cuenta no coincide.");
    } else {
      await addMembership({ userId: user.id, organizationId: org.id, role, canAdmin: true });
    }
    await setOrgAdmin(org.id, user.id, true);
  } catch (err) {
    await discardNewOrganization(org.id).catch(() => {});
    console.error("[consultorio] no se pudo crear:", err);
    return fail(500, "No se pudo crear el consultorio. Probá de nuevo.");
  }
  return { ok: true, organizationId: org.id, role };
}
