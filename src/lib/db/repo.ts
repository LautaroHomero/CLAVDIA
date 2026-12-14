import { decryptField, encryptField } from "@/lib/crypto/field";
import type { EvidenceCitation } from "@/lib/evidence/types";
import { randomUUID } from "node:crypto";
import type {
  Appointment,
  AppointmentChangeRequest,
  ChangeRequestKind,
  ChangeRequestStatus,
  Invoice,
  LabResult,
  Medication,
  OrgRef,
  Organization,
  Patient,
  PatientMessage,
  PrescriptionRequest,
  PriceItem,
  Provider,
  PatientBooking,
  ProviderSettings,
  Role,
  ScheduleOverride,
  ScheduleRule,
  Slot,
  StaffRole,
  User,
} from "@/lib/domain/types";
import { todayIso, STALE_APPOINTMENT_MINUTES, demoHalfHourFloor, realNowIso, shiftIso } from "@/lib/domain/clock";
import { coverageLabel, matchInsurer } from "@/lib/domain/insurance-match";
import { catalogPriceForReason, upsertProviderCatalogPrice } from "./billing-repo";
import { listInsurers } from "./insurance-repo";
import { getSql } from "./connection";
import {
  DEFAULT_BREAK_MINUTES,
  DEFAULT_SLOT_MINUTES,
  DEFAULT_WINDOW_DAYS,
  MIN_WINDOW_DAYS,
  desiredSlots,
  mergeWindows,
  overlapsBusy,
  resolveDayWindows,
  slotsNeeded,
  validateTiming,
  validateWindows,
} from "./slots";

type Row = Record<string, unknown>;
const uid = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------

const toProvider = (r: Row): Provider => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  name: r.name as string,
  specialty: r.specialty as string,
  roomLabel: r.room_label as string,
  defaultFee: Number(r.default_fee ?? 0),
  active: Boolean(r.active ?? true),
});

const toMedication = (r: Row): Medication => ({
  name: r.name as string,
  dose: r.dose as string,
  lastPrescribed: r.last_prescribed as string,
  chronic: Boolean(r.chronic),
});

const toPatient = (r: Row, meds: Medication[]): Patient => ({
  id: r.id as string,
  fullName: r.full_name as string,
  dni: r.dni as string,
  dateOfBirth: r.date_of_birth as string,
  phone: r.phone as string,
  email: r.email as string,
  coverage: r.coverage as string,
  insurerId: (r.insurer_id as string | null) ?? null,
  insurancePlan: (r.insurance_plan as string) ?? "",
  insuranceMember: (r.insurance_member as string) ?? "",
  allergies: JSON.parse(decryptField(r.allergies as string) || "[]"),
  activeConditions: JSON.parse(decryptField(r.active_conditions as string) || "[]"),
  medications: meds,
  notes: decryptField(r.notes as string) ?? undefined,
});

const toAppointment = (r: Row): Appointment => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  patientId: r.patient_id as string,
  providerId: r.provider_id as string,
  start: r.start as string,
  durationMinutes: Number(r.duration_minutes),
  reason: r.reason as string,
  itemId: (r.item_id as string) ?? undefined,
  status: r.status as Appointment["status"],
  price: Number(r.price ?? 0),
  actualStart: (r.actual_start as string) ?? undefined,
  actualEnd: (r.actual_end as string) ?? undefined,
  startedAt: (r.started_at as string) ?? undefined,
  finishedAt: (r.finished_at as string) ?? undefined,
  arrivedAt: (r.arrived_at as string) ?? undefined,
  onTheWayAt: (r.on_the_way_at as string) ?? undefined,
  paymentHoldUntil: (r.payment_hold_until as string) ?? undefined,
  createdVia: r.created_via as Appointment["createdVia"],
});

const toSlot = (r: Row): Slot => ({
  id: r.id as string,
  providerId: r.provider_id as string,
  start: r.start as string,
  durationMinutes: Number(r.duration_minutes),
  breakMinutes: Number(r.break_minutes ?? 0),
  taken: Boolean(r.taken),
});

const toInvoice = (r: Row): Invoice => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  patientId: r.patient_id as string,
  date: r.date as string,
  concept: r.concept as string,
  amount: Number(r.amount),
  status: r.status as Invoice["status"],
});

const toLab = (r: Row): LabResult => ({
  id: r.id as string,
  patientId: r.patient_id as string,
  date: r.date as string,
  panel: r.panel as string,
  status: r.status as LabResult["status"],
  summary: r.summary as string,
});

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------

const toOrg = (r: Row): Organization => ({
  id: r.id as string,
  name: r.name as string,
  slug: r.slug as string,
  address: r.address as string,
  city: (r.city as string) ?? "",
  hours: r.hours as string,
  phone: r.phone as string,
  whatsappFrom: (r.whatsapp_from as string) ?? "",
  patientBooking: r.patient_booking === "open" ? "open" : "off",
  adminIds: JSON.parse((r.admin_ids as string) || "[]"),
});

export async function listOrganizations(): Promise<Organization[]> {
  const rows = (await getSql()`SELECT * FROM organizations ORDER BY name`) as unknown as Row[];
  return rows.map(toOrg);
}

export async function getOrganization(id: string): Promise<Organization | undefined> {
  const [r] = (await getSql()`SELECT * FROM organizations WHERE id = ${id}`) as unknown as Row[];
  return r ? toOrg(r) : undefined;
}

function normName(s: string): string {
  return s.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function slugify(s: string): string {
  return normName(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "org";
}

export async function createOrganization(input: {
  name: string;
  address?: string;
  city?: string;
  phone?: string;
  hours?: string;
}): Promise<Organization> {
  const sql = getSql();
  let slug = slugify(input.name);
  const [taken] = (await sql`SELECT 1 FROM organizations WHERE slug = ${slug}`) as unknown as Row[];
  if (taken) slug = `${slug}-${uid("").slice(1, 5)}`;
  const id = uid("org");
  await sql`
    INSERT INTO organizations (id, name, slug, address, city, hours, phone, created_at)
    VALUES (${id}, ${input.name.trim()}, ${slug}, ${input.address?.trim() ?? ""}, ${input.city?.trim() ?? ""},
            ${input.hours?.trim() || "Lunes a viernes de 8 a 18 h"}, ${input.phone?.trim() ?? ""}, ${new Date().toISOString()})`;
  return (await getOrganization(id))!;
}

/**
 * Deshace un alta de consultorio que falló a mitad de camino (onboarding): borra lo que se
 * llegó a crear. Solo para un consultorio recién creado, sin turnos ni pacientes.
 */
export async function discardNewOrganization(orgId: string): Promise<void> {
  await getSql().begin(async (tx) => {
    const [used] = (await tx`SELECT 1 FROM appointments WHERE organization_id = ${orgId} LIMIT 1`) as unknown as Row[];
    if (used) return;
    await tx`DELETE FROM slots WHERE organization_id = ${orgId}`;
    await tx`DELETE FROM provider_schedule_rules WHERE organization_id = ${orgId}`;
    await tx`DELETE FROM memberships WHERE organization_id = ${orgId}`;
    await tx`DELETE FROM providers WHERE organization_id = ${orgId}`;
    await tx`DELETE FROM organizations WHERE id = ${orgId}`;
  });
}

export async function setOrgWhatsApp(orgId: string, whatsappFrom: string): Promise<void> {
  await getSql()`UPDATE organizations SET whatsapp_from = ${whatsappFrom} WHERE id = ${orgId}`;
}

export async function setOrgPatientBooking(orgId: string, mode: PatientBooking): Promise<void> {
  await getSql()`UPDATE organizations SET patient_booking = ${mode} WHERE id = ${orgId}`;
}

export async function organizationNameTaken(name: string, exceptId = ""): Promise<boolean> {
  const t = normName(name);
  const rows = (await getSql()`SELECT name FROM organizations WHERE id <> ${exceptId}`) as unknown as Row[];
  return rows.some((r) => normName(r.name as string) === t);
}

/** Datos públicos del consultorio (los que ve el paciente al reservar). El slug no cambia. */
export async function updateOrganization(
  id: string,
  data: { name: string; address: string; city: string; phone: string; hours: string },
): Promise<void> {
  await getSql()`
    UPDATE organizations
    SET name = ${data.name}, address = ${data.address}, city = ${data.city}, phone = ${data.phone}, hours = ${data.hours}
    WHERE id = ${id}`;
}

/**
 * Datos propios de una persona del equipo. El nombre se copia a sus agendas (providers) en todos
 * los consultorios; la especialidad, solo a la del profesional indicado. El DNI no se toca.
 */
export async function updateStaffProfile(
  userId: string,
  data: { name: string; email: string; phone: string; providerId?: string; specialty?: string },
): Promise<void> {
  await getSql().begin(async (tx) => {
    await tx`UPDATE users SET name = ${data.name}, email = ${normEmail(data.email)}, phone = ${data.phone} WHERE id = ${userId}`;
    await tx`UPDATE providers SET name = ${data.name}
      WHERE id IN (SELECT provider_id FROM memberships WHERE user_id = ${userId} AND provider_id IS NOT NULL)`;
    if (data.providerId && data.specialty) {
      await tx`UPDATE providers SET specialty = ${data.specialty} WHERE id = ${data.providerId}`;
    }
  });
}

/**
 * Otorga o quita el rol de administrador del consultorio a un usuario. No
 * borra su membership ni su rol de médico/recepción — solo cambia si puede
 * administrar (dar de alta/baja al equipo, designar otros admins, etc.).
 */
export async function setOrgAdmin(orgId: string, userId: string, isAdmin: boolean): Promise<void> {
  const org = await getOrganization(orgId);
  if (!org) return;
  const next = new Set(org.adminIds);
  if (isAdmin) next.add(userId);
  else next.delete(userId);
  await getSql()`UPDATE organizations SET admin_ids = ${JSON.stringify([...next])} WHERE id = ${orgId}`;
}

// ---------------------------------------------------------------------------
// Users, memberships, auth
// ---------------------------------------------------------------------------

const toUser = (r: Row): User => ({
  id: r.id as string,
  name: r.name as string,
  email: (r.email as string) ?? "",
  dni: (r.dni as string) ?? "",
  phone: (r.phone as string) ?? "",
  role: r.role as Role,
  patientId: (r.patient_id as string) ?? undefined,
  sessionsValidAfter: r.sessions_valid_after ? new Date(r.sessions_valid_after as string).getTime() : undefined,
});

export interface Membership {
  organizationId: string;
  organizationName: string;
  role: StaffRole;
  providerId?: string;
  specialty?: string;
  canAdmin: boolean;
}

export async function membershipsForUser(userId: string): Promise<Membership[]> {
  const rows = (await getSql()`
    SELECT m.organization_id, o.name AS org_name, o.admin_ids, m.role, m.provider_id, p.specialty
    FROM memberships m
    JOIN organizations o ON o.id = m.organization_id
    LEFT JOIN providers p ON p.id = m.provider_id
    WHERE m.user_id = ${userId}
    ORDER BY o.name`) as unknown as Row[];
  return rows.map((r) => {
    const adminIds: string[] = JSON.parse((r.admin_ids as string) || "[]");
    return {
      organizationId: r.organization_id as string,
      organizationName: r.org_name as string,
      role: r.role as StaffRole,
      providerId: (r.provider_id as string) ?? undefined,
      specialty: (r.specialty as string) ?? undefined,
      // Admin viene de organizations.admin_ids, no del rol — ver setOrgAdmin.
      canAdmin: adminIds.includes(userId),
    };
  });
}

export interface OrgMember {
  userId: string;
  name: string;
  email: string;
  role: StaffRole;
  providerId?: string;
  specialty?: string;
  isAdmin: boolean;
}

/** Todo el equipo (médicos + recepción) del consultorio, con quién administra. */
export async function listOrgMembers(orgId: string): Promise<OrgMember[]> {
  const org = await getOrganization(orgId);
  const adminIds = new Set(org?.adminIds ?? []);
  const rows = (await getSql()`
    SELECT u.id AS user_id, u.name, u.email, m.role, m.provider_id, p.specialty
    FROM memberships m
    JOIN users u ON u.id = m.user_id
    LEFT JOIN providers p ON p.id = m.provider_id
    WHERE m.organization_id = ${orgId}
    ORDER BY u.name`) as unknown as Row[];
  return rows.map((r) => ({
    userId: r.user_id as string,
    name: r.name as string,
    email: (r.email as string) ?? "",
    role: r.role as StaffRole,
    providerId: (r.provider_id as string) ?? undefined,
    specialty: (r.specialty as string) ?? undefined,
    isAdmin: adminIds.has(r.user_id as string),
  }));
}

export async function patientOrgs(patientId: string): Promise<OrgRef[]> {
  const rows = (await getSql()`
    SELECT o.id, o.name FROM patient_organizations po
    JOIN organizations o ON o.id = po.organization_id
    WHERE po.patient_id = ${patientId} ORDER BY o.name`) as unknown as Row[];
  return rows.map((r) => ({ id: r.id as string, name: r.name as string }));
}

export async function joinPatientOrg(patientId: string, organizationId: string): Promise<void> {
  await getSql()`
    INSERT INTO patient_organizations (patient_id, organization_id, joined_at)
    VALUES (${patientId}, ${organizationId}, ${new Date().toISOString()})
    ON CONFLICT DO NOTHING`;
}

export const normEmail = (s: string): string => s.trim().toLowerCase();

/** Digits only, trailing 8 — tolerant of +54 / 0 / 15 / area-code variations. */
export const normPhone = (s: string): string => s.replace(/\D/g, "").slice(-8);

/** The portal login bound to a patient record, if one has been claimed. */
export async function getUserByPatientId(patientId: string): Promise<User | undefined> {
  const [r] = (await getSql()`SELECT * FROM users WHERE patient_id = ${patientId}`) as unknown as Row[];
  return r ? toUser(r) : undefined;
}

/**
 * La cuenta de acceso del paciente copia nombre, email, teléfono y DNI de su ficha: si la ficha
 * cambia, se actualiza también, si no "Olvidé mi PIN" y el ingreso por DNI siguen usando los datos
 * viejos. Un cambio de email o teléfono anula los códigos de recuperación pendientes.
 */
export async function syncPatientLogin(
  patientId: string,
  v: { name: string; email: string; phone: string; dni: string },
  contactChanged: boolean,
): Promise<void> {
  const sql = getSql();
  const [u] = (await sql`SELECT id FROM users WHERE patient_id = ${patientId}`) as unknown as Row[];
  if (!u) return;
  await sql`
    UPDATE users SET name = ${v.name.trim()}, email = ${normEmail(v.email)}, phone = ${v.phone.trim()}, dni = ${v.dni.trim()}
    WHERE id = ${u.id as string}`;
  if (contactChanged) {
    await sql`UPDATE pin_reset_codes SET consumed_at = ${new Date().toISOString()} WHERE user_id = ${u.id as string} AND consumed_at IS NULL`;
  }
}

/** ¿Hay OTRA cuenta (distinta de la de este paciente) con ese email? */
export async function emailTakenByOther(email: string, patientId: string): Promise<boolean> {
  const t = normEmail(email);
  const rows = (await getSql()`
    SELECT 1 FROM users WHERE lower(trim(email)) = ${t} AND (patient_id IS NULL OR patient_id <> ${patientId})`) as unknown as Row[];
  return rows.length > 0;
}

export async function getUserByName(
  name: string,
): Promise<(User & { pinHash: string; pinSalt: string }) | undefined> {
  const target = normName(name);
  const rows = (await getSql()`SELECT * FROM users`) as unknown as Row[];
  const r = rows.find((row) => normName(row.name as string) === target);
  if (!r) return undefined;
  return { ...toUser(r), pinHash: r.pin_hash as string, pinSalt: r.pin_salt as string };
}

/** Primary login lookup — email is the identifier for every role. */
export async function getUserByEmail(
  email: string,
): Promise<(User & { pinHash: string; pinSalt: string }) | undefined> {
  const target = normEmail(email);
  if (!target) return undefined;
  // Usa el índice users_email_unique (lower(trim(email))) en vez de traer todos los usuarios.
  const [r] = (await getSql()`
    SELECT * FROM users WHERE trim(email) <> '' AND lower(trim(email)) = ${target}`) as unknown as Row[];
  if (!r) return undefined;
  return { ...toUser(r), pinHash: r.pin_hash as string, pinSalt: r.pin_salt as string };
}

export async function getUser(id: string): Promise<User | undefined> {
  const [r] = (await getSql()`SELECT * FROM users WHERE id = ${id}`) as unknown as Row[];
  return r ? toUser(r) : undefined;
}

export async function userNameTaken(name: string): Promise<boolean> {
  const t = normName(name);
  const rows = (await getSql()`SELECT name FROM users`) as unknown as Row[];
  return rows.some((r) => normName(r.name as string) === t);
}

export async function userEmailTaken(email: string): Promise<boolean> {
  const t = normEmail(email);
  const rows = (await getSql()`SELECT email FROM users`) as unknown as Row[];
  return rows.some((r) => normEmail((r.email as string) ?? "") === t);
}

export async function createUser(args: {
  name: string;
  email: string;
  role: Role;
  /** "" leaves the account without a usable PIN — the person sets it via recovery. */
  pinHash: string;
  pinSalt: string;
  dni?: string;
  phone?: string;
  patientId?: string;
}): Promise<User> {
  const id = uid("u");
  const email = normEmail(args.email);
  const dni = (args.dni ?? "").trim();
  const phone = (args.phone ?? "").trim();
  await getSql()`
    INSERT INTO users (id, name, email, dni, phone, role, pin_hash, pin_salt, patient_id)
    VALUES (${id}, ${args.name.trim()}, ${email}, ${dni}, ${phone}, ${args.role}, ${args.pinHash}, ${args.pinSalt}, ${args.patientId ?? null})`;
  return { id, name: args.name.trim(), email, dni, phone, role: args.role, patientId: args.patientId };
}

const bareDni = (s: string) => s.replace(/\D/g, "");

/** True when the account has a PIN set (recovery flow fills it in the first time). */
export const hasUsablePin = (u: { pinHash?: string } | undefined): boolean => !!u?.pinHash;

/** Any login (any role) whose DNI matches, plus its PIN material. */
export async function getUserByDni(
  dni: string,
): Promise<(User & { pinHash: string; pinSalt: string }) | undefined> {
  const target = bareDni(dni);
  if (!target) return undefined;
  const sql = getSql();
  // Usa el índice users_dni_unique (misma expresión) en vez de recorrer todos los usuarios.
  const [r] = (await sql`
    SELECT * FROM users
    WHERE trim(dni) <> '' AND replace(replace(trim(dni), '.', ''), ' ', '') = ${target}`) as unknown as Row[];
  if (r) return { ...toUser(r), pinHash: r.pin_hash as string, pinSalt: r.pin_salt as string };
  // Fallback for patient logins created before users.dni existed.
  const p = await getPatientByDni(dni);
  if (!p) return undefined;
  const [pr] = (await sql`SELECT * FROM users WHERE patient_id = ${p.id}`) as unknown as Row[];
  return pr ? { ...toUser(pr), pinHash: pr.pin_hash as string, pinSalt: pr.pin_salt as string } : undefined;
}

/**
 * Ensure the patient behind `patientId` has a portal login. No-op if one exists.
 * The account starts without a PIN — the patient sets it through recovery using
 * the email / phone the clinic loaded.
 */
export async function ensurePatientLogin(args: {
  patientId: string;
  name: string;
  email: string;
  dni: string;
  phone: string;
}): Promise<User> {
  const existing = await getUserByPatientId(args.patientId);
  if (existing) return existing;
  return createUser({
    name: args.name,
    email: args.email,
    role: "paciente",
    pinHash: "",
    pinSalt: "",
    dni: args.dni,
    phone: args.phone,
    patientId: args.patientId,
  });
}

export async function updateUserPin(userId: string, pin: { hash: string; salt: string }): Promise<void> {
  // Cambiar el PIN revoca todas las sesiones abiertas (una cookie robada deja de servir).
  await getSql()`UPDATE users SET pin_hash = ${pin.hash}, pin_salt = ${pin.salt},
    sessions_valid_after = ${new Date()} WHERE id = ${userId}`;
}

/** "Cerrar sesión en todos los dispositivos". */
export async function revokeSessions(userId: string): Promise<void> {
  await getSql()`UPDATE users SET sessions_valid_after = ${new Date()} WHERE id = ${userId}`;
}

/** Resolve a login (any role) from an email or a DNI. */
export async function findLogin(args: { email?: string; dni?: string }): Promise<User | undefined> {
  const raw = (args.email ?? args.dni ?? "").trim();
  if (!raw) return undefined;
  const hit = raw.includes("@") ? await getUserByEmail(raw) : await getUserByDni(raw);
  if (!hit) return undefined;
  return { id: hit.id, name: hit.name, email: hit.email, dni: hit.dni, phone: hit.phone, role: hit.role, patientId: hit.patientId };
}

// ---------------------------------------------------------------------------
// One-time PIN-recovery codes
// ---------------------------------------------------------------------------

export type PinResetCode = {
  id: string;
  userId: string;
  codeHash: string;
  codeSalt: string;
  channel: string;
  sentTo: string;
  attempts: number;
  createdAt: string;
  expiresAt: string;
  consumedAt: string | null;
};

const toPinResetCode = (r: Row): PinResetCode => ({
  id: r.id as string,
  userId: r.user_id as string,
  codeHash: r.code_hash as string,
  codeSalt: r.code_salt as string,
  channel: r.channel as string,
  sentTo: r.sent_to as string,
  attempts: Number(r.attempts),
  createdAt: r.created_at as string,
  expiresAt: r.expires_at as string,
  consumedAt: (r.consumed_at as string) ?? null,
});

/** Invalidates any earlier outstanding code for the user, then stores the new one. */
export async function createPinResetCode(args: {
  userId: string;
  codeHash: string;
  codeSalt: string;
  channel: string;
  sentTo: string;
  ttlMinutes: number;
}): Promise<PinResetCode> {
  const sql = getSql();
  const now = new Date();
  await sql`UPDATE pin_reset_codes SET consumed_at = ${now.toISOString()} WHERE user_id = ${args.userId} AND consumed_at IS NULL`;
  const id = uid("prc");
  const expires = new Date(now.getTime() + args.ttlMinutes * 60_000);
  await sql`
    INSERT INTO pin_reset_codes (id, user_id, code_hash, code_salt, channel, sent_to, attempts, created_at, expires_at)
    VALUES (${id}, ${args.userId}, ${args.codeHash}, ${args.codeSalt}, ${args.channel}, ${args.sentTo}, 0, ${now.toISOString()}, ${expires.toISOString()})`;
  const [r] = (await sql`SELECT * FROM pin_reset_codes WHERE id = ${id}`) as unknown as Row[];
  return toPinResetCode(r);
}

/** The user's most recent still-valid (unconsumed, unexpired) code, if any. */
export async function activePinResetCode(userId: string): Promise<PinResetCode | undefined> {
  const [r] = (await getSql()`
    SELECT * FROM pin_reset_codes
    WHERE user_id = ${userId} AND consumed_at IS NULL AND expires_at > ${new Date().toISOString()}
    ORDER BY created_at DESC LIMIT 1`) as unknown as Row[];
  return r ? toPinResetCode(r) : undefined;
}

export async function bumpPinResetAttempts(id: string): Promise<number> {
  const [r] = (await getSql()`
    UPDATE pin_reset_codes SET attempts = attempts + 1 WHERE id = ${id} RETURNING attempts`) as unknown as Row[];
  return Number(r?.attempts ?? 0);
}

export async function consumePinResetCode(id: string): Promise<void> {
  await getSql()`UPDATE pin_reset_codes SET consumed_at = ${new Date().toISOString()} WHERE id = ${id}`;
}

export async function addMembership(args: {
  userId: string;
  organizationId: string;
  role: StaffRole;
  providerId?: string;
  canAdmin?: boolean;
}): Promise<void> {
  await getSql()`
    INSERT INTO memberships (user_id, organization_id, role, provider_id, can_admin)
    VALUES (${args.userId}, ${args.organizationId}, ${args.role}, ${args.providerId ?? null}, ${args.canAdmin ? 1 : 0})
    ON CONFLICT (user_id, organization_id)
    DO UPDATE SET role = EXCLUDED.role, provider_id = EXCLUDED.provider_id, can_admin = EXCLUDED.can_admin`;
}

// ---------------------------------------------------------------------------
// Providers (per org)
// ---------------------------------------------------------------------------

export async function listProviders(
  orgId: string,
  opts: { activeOnly?: boolean } = {},
): Promise<Provider[]> {
  const rows = (await getSql()`
    SELECT * FROM providers
    WHERE organization_id = ${orgId}
      AND (${opts.activeOnly ? 1 : 0} = 0 OR active = 1)
    ORDER BY name`) as unknown as Row[];
  return rows.map(toProvider);
}

export async function getProvider(id: string): Promise<Provider | undefined> {
  const [r] = (await getSql()`SELECT * FROM providers WHERE id = ${id}`) as unknown as Row[];
  return r ? toProvider(r) : undefined;
}

/** Todos los profesionales activos de todas las organizaciones — para el cron que rueda la agenda. */
export async function listAllActiveProviders(): Promise<Provider[]> {
  const rows = (await getSql()`SELECT * FROM providers WHERE active = 1 ORDER BY organization_id, name`) as unknown as Row[];
  return rows.map(toProvider);
}

/**
 * Dar de baja / reactivar un profesional. No borra nada: un profesional
 * inactivo deja de ofrecer turnos nuevos (ver `listOpenSlots`) pero su
 * historial (turnos, facturas, informes) sigue intacto y visible.
 */
export async function setProviderActive(id: string, active: boolean): Promise<void> {
  await getSql()`UPDATE providers SET active = ${active ? 1 : 0} WHERE id = ${id}`;
}

// ---------------------------------------------------------------------------
// Provider settings — per-professional policy for MANUAL appointment changes
// ---------------------------------------------------------------------------

const DEFAULT_PROVIDER_SETTINGS: ProviderSettings = {
  whoCanChange: "anyone",
  lateChangePolicy: "direct",
  patientBooking: null,
};

export async function getProviderSettings(providerId: string): Promise<ProviderSettings> {
  const [r] = (await getSql()`
    SELECT who_can_change, late_change_policy, patient_booking FROM provider_settings WHERE provider_id = ${providerId}`) as unknown as Row[];
  if (!r) return { ...DEFAULT_PROVIDER_SETTINGS };
  return {
    whoCanChange: (r.who_can_change as ProviderSettings["whoCanChange"]) ?? "anyone",
    lateChangePolicy: (r.late_change_policy as ProviderSettings["lateChangePolicy"]) ?? "direct",
    patientBooking: r.patient_booking === "open" || r.patient_booking === "off" ? r.patient_booking : null,
  };
}

/** Nombre y nacimiento de varios pacientes en UNA consulta (en vez de `getPatient` por turno, que además trae medicación). */
export async function getPatientNames(ids: string[]): Promise<Map<string, { fullName: string; dateOfBirth: string }>> {
  const out = new Map<string, { fullName: string; dateOfBirth: string }>();
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return out;
  const rows = (await getSql()`SELECT id, full_name, date_of_birth FROM patients WHERE id = ANY(${uniq})`) as unknown as Row[];
  for (const r of rows) out.set(r.id as string, { fullName: r.full_name as string, dateOfBirth: r.date_of_birth as string });
  return out;
}

export async function getProviderNames(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return out;
  const rows = (await getSql()`SELECT id, name FROM providers WHERE id = ANY(${uniq})`) as unknown as Row[];
  for (const r of rows) out.set(r.id as string, r.name as string);
  return out;
}

/** Ajustes de varios profesionales en una consulta (los que no tienen fila usan los valores por defecto). */
export async function providerSettingsMap(ids: string[]): Promise<Map<string, ProviderSettings>> {
  const uniq = [...new Set(ids)];
  const out = new Map<string, ProviderSettings>(uniq.map((id) => [id, { ...DEFAULT_PROVIDER_SETTINGS }]));
  if (uniq.length === 0) return out;
  const rows = (await getSql()`
    SELECT provider_id, who_can_change, late_change_policy, patient_booking FROM provider_settings
    WHERE provider_id = ANY(${uniq})`) as unknown as Row[];
  for (const r of rows) {
    out.set(r.provider_id as string, {
      whoCanChange: (r.who_can_change as ProviderSettings["whoCanChange"]) ?? "anyone",
      lateChangePolicy: (r.late_change_policy as ProviderSettings["lateChangePolicy"]) ?? "direct",
      patientBooking: r.patient_booking === "open" || r.patient_booking === "off" ? r.patient_booking : null,
    });
  }
  return out;
}

/** Turnos y horarios libres por día de un rango, en dos consultas (en vez de dos por día). */
export async function dayCounts(
  orgId: string,
  opts: { providerId?: string; from: string; to: string },
): Promise<Map<string, { appts: number; free: number }>> {
  const sql = getSql();
  await ensureSlotWindow(orgId, opts.providerId, opts.to);
  const lo = `${opts.from}T00:00:00`;
  const hi = `${opts.to}T23:59:59`;
  const pid = opts.providerId ?? null;
  const [appts, free] = await Promise.all([
    sql`SELECT substr(start, 1, 10) AS d, count(*)::int AS n FROM appointments
        WHERE organization_id = ${orgId} AND status IN ('scheduled', 'in-progress') AND start >= ${lo} AND start <= ${hi}
          AND (${pid}::text IS NULL OR provider_id = ${pid}) GROUP BY 1`,
    sql`SELECT substr(s.start, 1, 10) AS d, count(*)::int AS n FROM slots s JOIN providers p ON p.id = s.provider_id
        WHERE s.organization_id = ${orgId} AND s.taken = 0 AND p.active = 1 AND s.start >= ${realNowIso()}
          AND s.start >= ${lo} AND s.start <= ${hi} AND (${pid}::text IS NULL OR s.provider_id = ${pid}) GROUP BY 1`,
  ]);
  const out = new Map<string, { appts: number; free: number }>();
  for (const r of appts as unknown as Row[]) out.set(r.d as string, { appts: Number(r.n), free: 0 });
  for (const r of free as unknown as Row[]) out.set(r.d as string, { appts: out.get(r.d as string)?.appts ?? 0, free: Number(r.n) });
  return out;
}

/** Override de reserva online de varios profesionales en una sola consulta (`null` = hereda de la clínica). */
export async function providerBookingOverrides(providerIds: string[]): Promise<Map<string, PatientBooking | null>> {
  const out = new Map<string, PatientBooking | null>(providerIds.map((id) => [id, null]));
  if (providerIds.length === 0) return out;
  const rows = (await getSql()`
    SELECT provider_id, patient_booking FROM provider_settings WHERE provider_id = ANY(${providerIds})`) as unknown as Row[];
  for (const r of rows) {
    if (r.patient_booking === "open" || r.patient_booking === "off") out.set(r.provider_id as string, r.patient_booking);
  }
  return out;
}

export async function setProviderSettings(
  providerId: string,
  patch: Partial<ProviderSettings>,
): Promise<ProviderSettings> {
  const next = { ...(await getProviderSettings(providerId)), ...patch };
  await getSql()`
    INSERT INTO provider_settings (provider_id, who_can_change, late_change_policy, patient_booking)
    VALUES (${providerId}, ${next.whoCanChange}, ${next.lateChangePolicy}, ${next.patientBooking})
    ON CONFLICT (provider_id)
    DO UPDATE SET who_can_change = EXCLUDED.who_can_change, late_change_policy = EXCLUDED.late_change_policy,
                  patient_booking = EXCLUDED.patient_booking`;
  return next;
}

// ---------------------------------------------------------------------------
// Provider schedule — patrón semanal recurrente + overrides puntuales por
// fecha, que juntos determinan qué `slots` existen (ver `regenerateProviderSlots`).
// ---------------------------------------------------------------------------

const toScheduleRule = (r: Row): ScheduleRule => ({
  id: r.id as string,
  providerId: r.provider_id as string,
  weekday: Number(r.weekday),
  startTime: r.start_time as string,
  endTime: r.end_time as string,
});

const addDaysStr = (dateStr: string, n: number): string => {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export async function listWeeklyScheduleRules(providerId: string): Promise<ScheduleRule[]> {
  const rows = (await getSql()`
    SELECT * FROM provider_schedule_rules WHERE provider_id = ${providerId} ORDER BY weekday, start_time`) as unknown as Row[];
  return rows.map(toScheduleRule);
}

/** Reemplaza todo el patrón semanal de un profesional (delete-all + insert-all, una sola vez guardado). */
export async function replaceWeeklyScheduleRules(
  providerId: string,
  organizationId: string,
  rules: { weekday: number; startTime: string; endTime: string }[],
): Promise<ScheduleRule[]> {
  for (const r of rules) {
    if (!Number.isInteger(r.weekday) || r.weekday < 0 || r.weekday > 6) {
      throw new Error(`Día de la semana inválido: ${r.weekday}.`);
    }
  }
  const merged: typeof rules = [];
  for (let weekday = 0; weekday <= 6; weekday++) {
    const day = rules.filter((r) => r.weekday === weekday);
    // Cada horario tiene que ser válido por sí solo; los que se pisan se unen (no es un error).
    for (const w of day) {
      const err = validateWindows([w]);
      if (err) throw new Error(err);
    }
    merged.push(...mergeWindows(day).map((w) => ({ weekday, ...w })));
  }
  rules = merged;

  const sql = getSql();
  await sql.begin(async (tx) => {
    await tx`DELETE FROM provider_schedule_rules WHERE provider_id = ${providerId}`;
    if (rules.length > 0) {
      const rows = rules.map((r) => ({
        id: uid("shr"),
        organization_id: organizationId,
        provider_id: providerId,
        weekday: r.weekday,
        start_time: r.startTime,
        end_time: r.endTime,
      }));
      await tx`INSERT INTO provider_schedule_rules ${tx(rows)}`;
    }
  });
  return listWeeklyScheduleRules(providerId);
}

/** Overrides puntuales de un profesional en `[from, to]` (fechas inclusive, formato YYYY-MM-DD), agrupados por fecha. */
export async function listScheduleOverrides(
  providerId: string,
  opts: { from?: string; to?: string } = {},
): Promise<ScheduleOverride[]> {
  const rows = (await getSql()`
    SELECT * FROM provider_schedule_overrides
    WHERE provider_id = ${providerId}
      AND (${opts.from ?? null}::text IS NULL OR date >= ${opts.from ?? null})
      AND (${opts.to ?? null}::text IS NULL OR date <= ${opts.to ?? null})
    ORDER BY date, start_time`) as unknown as Row[];

  const byDate = new Map<string, Row[]>();
  for (const r of rows) {
    const date = r.date as string;
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date)!.push(r);
  }
  return [...byDate.entries()].map(([date, rs]) => {
    const closed = rs.some((r) => Boolean(r.closed));
    return {
      date,
      providerId,
      closed,
      windows: closed ? [] : rs.map((r) => ({ startTime: r.start_time as string, endTime: r.end_time as string })),
    };
  });
}

/** Define el horario de una fecha puntual: franjas propias, o `{closed:true}` (no atiende ese día). */
export async function setScheduleOverrideForDate(
  providerId: string,
  organizationId: string,
  date: string,
  spec: { closed: true } | { windows: { startTime: string; endTime: string }[] },
): Promise<ScheduleOverride> {
  if ("windows" in spec) {
    if (spec.windows.length === 0) throw new Error("Indicá al menos un horario, o marcá el día como cerrado.");
    for (const w of spec.windows) {
      const err = validateWindows([w]);
      if (err) throw new Error(err);
    }
    spec = { windows: mergeWindows(spec.windows) };
  }

  const sql = getSql();
  await sql.begin(async (tx) => {
    await tx`DELETE FROM provider_schedule_overrides WHERE provider_id = ${providerId} AND date = ${date}`;
    if ("closed" in spec) {
      await tx`
        INSERT INTO provider_schedule_overrides (id, organization_id, provider_id, date, closed)
        VALUES (${uid("sov")}, ${organizationId}, ${providerId}, ${date}, 1)`;
    } else {
      const rows = spec.windows.map((w) => ({
        id: uid("sov"),
        organization_id: organizationId,
        provider_id: providerId,
        date,
        start_time: w.startTime,
        end_time: w.endTime,
        closed: 0,
      }));
      await tx`INSERT INTO provider_schedule_overrides ${tx(rows)}`;
    }
  });
  return (await listScheduleOverrides(providerId, { from: date, to: date }))[0];
}

/** Quita el override de una fecha puntual: ese día vuelve a regirse por el patrón semanal. */
export async function clearScheduleOverrideForDate(providerId: string, date: string): Promise<void> {
  await getSql()`DELETE FROM provider_schedule_overrides WHERE provider_id = ${providerId} AND date = ${date}`;
}

export async function getSlotTiming(providerId: string): Promise<{ slotMinutes: number; breakMinutes: number }> {
  const [r] = (await getSql()`SELECT slot_minutes, break_minutes FROM providers WHERE id = ${providerId}`) as unknown as Row[];
  return {
    slotMinutes: Number(r?.slot_minutes ?? DEFAULT_SLOT_MINUTES),
    breakMinutes: Number(r?.break_minutes ?? DEFAULT_BREAK_MINUTES),
  };
}

/** Guarda la duración y el descanso. Después hay que correr `regenerateProviderSlots`. */
export async function setSlotTiming(providerId: string, slotMinutes: number, breakMinutes: number): Promise<void> {
  const error = validateTiming(slotMinutes, breakMinutes);
  if (error) throw new Error(error);
  await getSql()`UPDATE providers SET slot_minutes = ${slotMinutes}, break_minutes = ${breakMinutes} WHERE id = ${providerId}`;
}

/**
 * Reconcilia los `slots` materializados de un profesional con su horario
 * configurado (patrón semanal + overrides), para la ventana
 * `[fromDate, fromDate + days)`. Los turnos ya tomados (`taken=1`) NUNCA se
 * tocan aunque ya no encajen en el horario nuevo: `cancelAppointmentById`
 * reabre un slot buscándolo por `provider_id`+`start`, así que esa fila tiene
 * que seguir existiendo. Devuelve cuántos quedaron en conflicto para que la
 * UI avise, sin bloquear ni cancelar nada automáticamente.
 */
export async function regenerateProviderSlots(
  providerId: string,
  organizationId: string,
  opts: { fromDate?: string; nowIso?: string; days?: number } = {},
): Promise<{ created: number; removed: number; conflicts: number }> {
  const fromDate = opts.fromDate ?? todayIso();
  const nowIso = opts.nowIso ?? demoHalfHourFloor();
  const days = opts.days ?? DEFAULT_WINDOW_DAYS;
  const toDateExclusive = addDaysStr(fromDate, days);
  // Cambió el horario de este profesional: que el próximo pedido vuelva a reconciliar.
  for (const k of dateCheckedAt.keys()) if (k.startsWith(providerId + "|")) dateCheckedAt.delete(k);

  const sql = getSql();
  const range = [fromDate + "T00:00:00", toDateExclusive + "T00:00:00"] as const;
  const [rules, overrides, timing, existing, appointments] = await Promise.all([
    listWeeklyScheduleRules(providerId),
    listScheduleOverrides(providerId, { from: fromDate, to: toDateExclusive }),
    getSlotTiming(providerId),
    sql`SELECT id, start, taken, duration_minutes, break_minutes FROM slots
        WHERE provider_id = ${providerId} AND start >= ${range[0]} AND start < ${range[1]}` as unknown as Promise<Row[]>,
    sql`SELECT start, duration_minutes FROM appointments
        WHERE provider_id = ${providerId} AND status IN ('scheduled', 'in-progress')
          AND start >= ${range[0]} AND start < ${range[1]}` as unknown as Promise<Row[]>,
  ]);
  const { slotMinutes, breakMinutes } = timing;
  const busy = appointments.map((a) => ({ start: a.start as string, durationMinutes: Number(a.duration_minutes) }));
  // Un turno ya dado manda: si cambió la duración, no se ofrece nada que lo pise.
  const desired = desiredSlots(providerId, rules, overrides, {
    fromDate,
    notBeforeToday: nowIso,
    days,
    slotMinutes,
    breakMinutes,
  }).filter((s) => !overlapsBusy(s.start, slotMinutes, breakMinutes, busy));
  const desiredIds = new Set(desired.map((s) => s.id));

  // Un slot libre que quedó con la medida anterior se borra y se vuelve a crear.
  const stale = (r: Row) =>
    !desiredIds.has(r.id as string) || Number(r.duration_minutes) !== slotMinutes || Number(r.break_minutes) !== breakMinutes;
  const toDelete = existing.filter((r) => !Boolean(r.taken) && stale(r)).map((r) => r.id as string);
  const deleted = new Set(toDelete);
  const kept = new Set(existing.map((r) => r.id as string).filter((id) => !deleted.has(id)));
  const toInsert = desired.filter((s) => !kept.has(s.id));

  // Conflicto = turno tomado que quedó fuera de las franjas de atención (no por haber pasado la hora).
  const conflicts = existing.filter((r) => {
    if (!Boolean(r.taken)) return false;
    const start = r.start as string;
    const date = start.slice(0, 10);
    const time = start.slice(11, 16);
    const windows = resolveDayWindows(new Date(`${date}T12:00:00`).getDay(), date, rules, overrides);
    return !windows.some((w) => time >= w.startTime && time < w.endTime);
  }).length;

  // Lo normal es que no haya nada que cambiar: sin transacción (BEGIN/COMMIT son dos viajes a la base).
  if (toDelete.length > 0 || toInsert.length > 0) await sql.begin(async (tx) => {
    if (toDelete.length > 0) await tx`DELETE FROM slots WHERE id = ANY(${toDelete}) AND taken = 0`;
    if (toInsert.length > 0) {
      const rows = toInsert.map((s) => ({
        id: s.id,
        organization_id: organizationId,
        provider_id: s.providerId,
        start: s.start,
        duration_minutes: slotMinutes,
        break_minutes: breakMinutes,
        taken: 0,
      }));
      await tx`INSERT INTO slots ${tx(rows)} ON CONFLICT (id) DO NOTHING`;
    }
  });

  return { created: toInsert.length, removed: toDelete.length, conflicts };
}

// ---------------------------------------------------------------------------
// Appointment change requests (patient's < 24 h manual change, staff sign-off)
// ---------------------------------------------------------------------------

const toChangeRequest = (r: Row): AppointmentChangeRequest => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  appointmentId: r.appointment_id as string,
  providerId: r.provider_id as string,
  patientId: r.patient_id as string,
  kind: r.kind as ChangeRequestKind,
  newSlotId: (r.new_slot_id as string) ?? undefined,
  reason: (r.reason as string) ?? undefined,
  requestedBy: r.requested_by as string,
  createdAt: r.created_at as string,
  status: r.status as ChangeRequestStatus,
  decidedBy: (r.decided_by as string) ?? undefined,
  decidedAt: (r.decided_at as string) ?? undefined,
});

export async function createChangeRequest(args: {
  organizationId: string;
  appointmentId: string;
  providerId: string;
  patientId: string;
  kind: ChangeRequestKind;
  newSlotId?: string;
  reason?: string;
  requestedBy: string;
}): Promise<AppointmentChangeRequest> {
  const id = uid("chg");
  await getSql()`
    INSERT INTO appointment_change_requests
      (id, organization_id, appointment_id, provider_id, patient_id, kind, new_slot_id, reason, requested_by, created_at, status)
    VALUES (${id}, ${args.organizationId}, ${args.appointmentId}, ${args.providerId}, ${args.patientId}, ${args.kind},
            ${args.newSlotId ?? null}, ${args.reason ?? null}, ${args.requestedBy}, ${new Date().toISOString()}, 'pending')`;
  return (await getChangeRequest(id))!;
}

export async function getChangeRequest(id: string): Promise<AppointmentChangeRequest | undefined> {
  const [r] = (await getSql()`SELECT * FROM appointment_change_requests WHERE id = ${id}`) as unknown as Row[];
  return r ? toChangeRequest(r) : undefined;
}

export async function listChangeRequests(
  opts: {
    organizationId?: string;
    providerId?: string;
    patientId?: string;
    status?: ChangeRequestStatus;
  } = {},
): Promise<AppointmentChangeRequest[]> {
  const sql = getSql();
  const rows = (await sql`
    SELECT * FROM appointment_change_requests
    WHERE (${opts.organizationId ?? null}::text IS NULL OR organization_id = ${opts.organizationId ?? null})
      AND (${opts.providerId ?? null}::text IS NULL OR provider_id = ${opts.providerId ?? null})
      AND (${opts.patientId ?? null}::text IS NULL OR patient_id = ${opts.patientId ?? null})
      AND (${opts.status ?? null}::text IS NULL OR status = ${opts.status ?? null})
    ORDER BY created_at DESC`) as unknown as Row[];
  return rows.map(toChangeRequest);
}

export async function decideChangeRequest(
  id: string,
  args: { status: "approved" | "rejected"; decidedBy: string },
): Promise<void> {
  await getSql()`
    UPDATE appointment_change_requests
    SET status = ${args.status}, decided_by = ${args.decidedBy}, decided_at = ${new Date().toISOString()}
    WHERE id = ${id}`;
}

export async function providerNameTakenInOrg(orgId: string, name: string): Promise<boolean> {
  const t = normName(name);
  const rows = (await getSql()`SELECT name FROM providers WHERE organization_id = ${orgId}`) as unknown as Row[];
  return rows.some((r) => normName(r.name as string) === t);
}

/**
 * Creates a professional in an org: provider + login (if new) + membership + slots.
 * A person already registered (same DNI/email) is reused and just linked to this
 * org with a fresh agenda — their existing PIN stays.
 */
export async function createProfessional(args: {
  organizationId: string;
  name: string;
  email: string;
  dni: string;
  phone?: string;
  specialty: string;
  roomLabel: string;
  pinHash?: string;
  pinSalt?: string;
  canAdmin?: boolean;
}): Promise<{ provider: Provider; userId: string; reusedUser: boolean }> {
  const sql = getSql();
  const providerId = uid("prov");
  const byDni = await getUserByDni(args.dni);
  const byEmail = await getUserByEmail(args.email);
  // Mismo DNI y mismo email tienen que ser la misma persona; si no, no se mezcla una cuenta ajena.
  if (byDni && byEmail && byDni.id !== byEmail.id) {
    throw new Error("Ese DNI y ese email son de cuentas distintas. Revisá los datos.");
  }
  if (!byDni && byEmail && byEmail.dni && bareDni(byEmail.dni) !== bareDni(args.dni)) {
    throw new Error("Ese email ya es de otra persona (otro DNI).");
  }
  const existingUser = byDni ?? byEmail;
  if (existingUser && existingUser.role === "paciente") {
    throw new Error("Ese DNI o email es de una cuenta de paciente; un profesional necesita otra cuenta.");
  }
  const userId = existingUser?.id ?? uid("u");
  const reusedUser = Boolean(existingUser);

  if (existingUser) {
    const [mem] = (await sql`
      SELECT provider_id FROM memberships
      WHERE user_id = ${userId} AND organization_id = ${args.organizationId} AND role = 'medico'`) as unknown as Row[];
    if (mem?.provider_id) {
      return { provider: (await getProvider(mem.provider_id as string))!, userId, reusedUser: true };
    }
  }

  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO providers (id, organization_id, name, specialty, room_label, default_fee)
      VALUES (${providerId}, ${args.organizationId}, ${args.name.trim()}, ${args.specialty.trim()}, ${args.roomLabel.trim()}, 0)`;

    // Horario por defecto para un profesional nuevo: Lun-Vie 09:00–13:00,
    // editable después desde "Mi perfil" / "Profesionales".
    const defaultRules = [1, 2, 3, 4, 5].map((weekday) => ({
      id: uid("shr"),
      organization_id: args.organizationId,
      provider_id: providerId,
      weekday,
      start_time: "09:00",
      end_time: "13:00",
    }));
    await tx`INSERT INTO provider_schedule_rules ${tx(defaultRules)}`;

    if (!existingUser) {
      await tx`
        INSERT INTO users (id, name, email, dni, phone, role, pin_hash, pin_salt)
        VALUES (${userId}, ${args.name.trim()}, ${normEmail(args.email)}, ${(args.dni ?? "").trim()},
                ${(args.phone ?? "").trim()}, 'medico', ${args.pinHash ?? ""}, ${args.pinSalt ?? ""})`;
    }
    await tx`
      INSERT INTO memberships (user_id, organization_id, role, provider_id, can_admin)
      VALUES (${userId}, ${args.organizationId}, 'medico', ${providerId}, ${args.canAdmin ? 1 : 0})
      ON CONFLICT (user_id, organization_id)
      DO UPDATE SET role = 'medico', provider_id = EXCLUDED.provider_id, can_admin = EXCLUDED.can_admin`;
  });

  await regenerateProviderSlots(providerId, args.organizationId);
  return { provider: (await getProvider(providerId))!, userId, reusedUser };
}

// ---------------------------------------------------------------------------
// Patients (global ficha)
// ---------------------------------------------------------------------------

async function medsFor(patientId: string): Promise<Medication[]> {
  const rows = (await getSql()`SELECT * FROM medications WHERE patient_id = ${patientId} ORDER BY name`) as unknown as Row[];
  return rows.map(toMedication);
}

export async function getPatient(id: string): Promise<Patient | undefined> {
  const [r] = (await getSql()`SELECT * FROM patients WHERE id = ${id}`) as unknown as Row[];
  return r ? toPatient(r, await medsFor(id)) : undefined;
}

export async function getPatientByDni(dni: string): Promise<Patient | undefined> {
  const bare = dni.replace(/\D/g, "");
  const [r] = (await getSql()`
    SELECT * FROM patients WHERE replace(replace(dni, '.', ''), ' ', '') = ${bare}`) as unknown as Row[];
  return r ? toPatient(r, await medsFor(r.id as string)) : undefined;
}

export interface NewPatientInput {
  fullName: string;
  dni: string;
  dateOfBirth: string;
  coverage: string;
  insurancePlan?: string;
  insuranceMember?: string;
  phone?: string;
  email?: string;
  notes?: string;
}

/**
 * Cobertura escrita → obra social del catálogo + plan + texto a mostrar ("osde 310" → OSDE, "310",
 * "OSDE 310"). Si no se reconoce, queda el texto tal cual y sin obra social.
 */
async function resolveInsurance(coverage: string, plan?: string) {
  const text = coverage.trim();
  const m = matchInsurer(text, await listInsurers());
  if (!m) return { coverage: coverageLabel(text, plan ?? ""), insurerId: null, plan: plan?.trim() ?? "" };
  const finalPlan = plan?.trim() || m.plan;
  return { coverage: coverageLabel(m.insurer.name, finalPlan), insurerId: m.insurer.id, plan: finalPlan };
}

export async function createPatient(input: NewPatientInput): Promise<Patient> {
  const id = uid("pat");
  const ins = await resolveInsurance(input.coverage, input.insurancePlan);
  await getSql()`
    INSERT INTO patients (id, full_name, dni, date_of_birth, phone, email, coverage, insurer_id, insurance_plan, insurance_member,
                          allergies, active_conditions, notes)
    VALUES (${id}, ${input.fullName.trim()}, ${input.dni.trim()}, ${input.dateOfBirth.trim()},
            ${input.phone?.trim() ?? ""}, ${input.email?.trim() ?? ""}, ${ins.coverage}, ${ins.insurerId}, ${ins.plan},
            ${input.insuranceMember?.trim() ?? ""}, ${encryptField("[]")}, ${encryptField("[]")}, ${encryptField(input.notes?.trim() ?? null)})`;
  return (await getPatient(id))!;
}

export interface PatientPatch {
  fullName?: string;
  dni?: string;
  dateOfBirth?: string;
  phone?: string;
  email?: string;
  coverage?: string;
  insurancePlan?: string;
  insuranceMember?: string;
  notes?: string | null;
  allergies?: string[];
  activeConditions?: string[];
}

/** Manual edit of a patient's ficha (staff). Only the provided fields change. */
export async function updatePatient(id: string, patch: PatientPatch): Promise<Patient | undefined> {
  const sql = getSql();
  const set: Record<string, unknown> = {};
  const cols: Record<string, string> = {
    fullName: "full_name",
    dni: "dni",
    dateOfBirth: "date_of_birth",
    phone: "phone",
    email: "email",
  };
  for (const [key, col] of Object.entries(cols)) {
    const v = (patch as Record<string, unknown>)[key];
    if (typeof v === "string") set[col] = v.trim();
  }
  // Cobertura o plan: se vuelve a reconocer la obra social y se arma el texto a mostrar.
  if (typeof patch.coverage === "string" || typeof patch.insurancePlan === "string") {
    const current = typeof patch.coverage === "string" ? undefined : await getPatient(id);
    const text = typeof patch.coverage === "string" ? patch.coverage : (current?.coverage ?? "");
    // Si cambia el plan pero no la cobertura, el texto viejo ya trae el plan viejo: se reconoce sin él.
    const base = current?.insurancePlan && text.endsWith(current.insurancePlan)
      ? text.slice(0, -current.insurancePlan.length)
      : text;
    const ins = await resolveInsurance(base, patch.insurancePlan);
    set.coverage = ins.coverage;
    set.insurer_id = ins.insurerId;
    set.insurance_plan = ins.plan;
  }
  if (typeof patch.insuranceMember === "string") set.insurance_member = patch.insuranceMember.trim().slice(0, 40);
  if (patch.notes !== undefined) set.notes = patch.notes === null ? null : encryptField(patch.notes.trim() || null);
  if (patch.allergies !== undefined) {
    set.allergies = encryptField(JSON.stringify(patch.allergies.map((s) => s.trim()).filter(Boolean)));
  }
  if (patch.activeConditions !== undefined) {
    set.active_conditions = encryptField(JSON.stringify(patch.activeConditions.map((s) => s.trim()).filter(Boolean)));
  }
  if (Object.keys(set).length > 0) {
    await sql`UPDATE patients SET ${sql(set)} WHERE id = ${id}`;
  }
  return getPatient(id);
}

// ---------------------------------------------------------------------------
// Medications
// ---------------------------------------------------------------------------

export type MedicationRow = Medication & { id: string };

export async function listMedications(patientId: string): Promise<MedicationRow[]> {
  const rows = (await getSql()`SELECT * FROM medications WHERE patient_id = ${patientId} ORDER BY name`) as unknown as Row[];
  return rows.map((r) => ({ id: r.id as string, ...toMedication(r) }));
}

export async function getMedication(
  id: string,
): Promise<(MedicationRow & { patientId: string }) | undefined> {
  const [r] = (await getSql()`SELECT * FROM medications WHERE id = ${id}`) as unknown as Row[];
  return r ? { id: r.id as string, patientId: r.patient_id as string, ...toMedication(r) } : undefined;
}

export async function addMedication(args: {
  patientId: string;
  name: string;
  dose: string;
  lastPrescribed?: string;
  chronic?: boolean;
}): Promise<MedicationRow> {
  const id = uid("med");
  await getSql()`
    INSERT INTO medications (id, patient_id, name, dose, last_prescribed, chronic)
    VALUES (${id}, ${args.patientId}, ${args.name.trim()}, ${args.dose.trim()},
            ${args.lastPrescribed?.trim() || todayIso()}, ${args.chronic ? 1 : 0})`;
  return (await getMedication(id))!;
}

export async function updateMedication(
  id: string,
  patch: { name?: string; dose?: string; lastPrescribed?: string; chronic?: boolean },
): Promise<void> {
  const sql = getSql();
  const set: Record<string, unknown> = {};
  if (patch.name !== undefined) set.name = patch.name.trim();
  if (patch.dose !== undefined) set.dose = patch.dose.trim();
  if (patch.lastPrescribed !== undefined) set.last_prescribed = patch.lastPrescribed.trim();
  if (patch.chronic !== undefined) set.chronic = patch.chronic ? 1 : 0;
  if (Object.keys(set).length === 0) return;
  await sql`UPDATE medications SET ${sql(set)} WHERE id = ${id}`;
}

export async function removeMedication(id: string): Promise<void> {
  await getSql()`DELETE FROM medications WHERE id = ${id}`;
}

/**
 * Patients of an organization. With no `query` it returns everyone (ordered by
 * name); with a query it filters by name, DNI, email, phone or id — digits-only
 * on the query also match digits-only DNI / phone.
 */
export async function searchPatients(orgId: string, query: string): Promise<Patient[]> {
  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const like = `%${q}%`;
  const digitsLike = `%${digits}%`;
  const rows = (await getSql()`
    SELECT p.* FROM patients p
    JOIN patient_organizations po ON po.patient_id = p.id
    WHERE po.organization_id = ${orgId}
      AND ( ${q} = ''
         OR lower(p.full_name) LIKE ${like}
         OR lower(p.email) LIKE ${like}
         OR lower(p.phone) LIKE ${like}
         OR p.id = ${q}
         OR (${digits} <> '' AND replace(replace(p.dni, '.', ''), ' ', '') LIKE ${digitsLike})
         OR (${digits} <> '' AND replace(replace(replace(p.phone, '+', ''), '-', ''), ' ', '') LIKE ${digitsLike}) )
    ORDER BY p.full_name`) as unknown as Row[];
  return Promise.all(rows.map(async (r) => toPatient(r, await medsFor(r.id as string))));
}

export async function patientInOrg(patientId: string, orgId: string): Promise<boolean> {
  const [r] = (await getSql()`
    SELECT 1 FROM patient_organizations WHERE patient_id = ${patientId} AND organization_id = ${orgId}`) as unknown as Row[];
  return Boolean(r);
}

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------

export async function getAppointment(id: string): Promise<Appointment | undefined> {
  const [r] = (await getSql()`SELECT * FROM appointments WHERE id = ${id}`) as unknown as Row[];
  return r ? toAppointment(r) : undefined;
}

export async function getAppointmentsForPatient(
  patientId: string,
  orgIds?: string[],
): Promise<Appointment[]> {
  const rows = (await getSql()`SELECT * FROM appointments WHERE patient_id = ${patientId} ORDER BY start`) as unknown as Row[];
  const list = rows.map(toAppointment);
  return orgIds ? list.filter((a) => orgIds.includes(a.organizationId)) : list;
}

export async function getUpcomingAppointments(
  patientId: string,
  orgIds?: string[],
): Promise<Appointment[]> {
  return (await getAppointmentsForPatient(patientId, orgIds)).filter(
    (a) => a.status === "scheduled" && a.start >= todayIso(),
  );
}

/** Agenda view for an org: scheduled + in-progress, optional provider/date filter. */
export async function listAppointments(
  orgId: string,
  opts: { providerId?: string; date?: string } = {},
): Promise<Appointment[]> {
  const rows = (await getSql()`
    SELECT * FROM appointments
    WHERE organization_id = ${orgId}
      AND status IN ('scheduled', 'in-progress')
      AND (${opts.providerId ?? null}::text IS NULL OR provider_id = ${opts.providerId ?? null})
      AND (${opts.date ?? null}::text IS NULL OR substr(start, 1, 10) = ${opts.date ?? null})
    ORDER BY start`) as unknown as Row[];
  return rows.map(toAppointment);
}

export async function inProgressAppointment(
  providerId: string,
  date: string,
): Promise<Appointment | undefined> {
  const [r] = (await getSql()`
    SELECT * FROM appointments
    WHERE provider_id = ${providerId} AND substr(start, 1, 10) = ${date} AND status = 'in-progress' LIMIT 1`) as unknown as Row[];
  return r ? toAppointment(r) : undefined;
}

export async function nextScheduledAppointment(
  providerId: string,
  date: string,
): Promise<Appointment | undefined> {
  const [r] = (await getSql()`
    SELECT * FROM appointments
    WHERE provider_id = ${providerId} AND substr(start, 1, 10) = ${date} AND status = 'scheduled'
    ORDER BY start LIMIT 1`) as unknown as Row[];
  return r ? toAppointment(r) : undefined;
}

export async function providerAppointments(providerId: string): Promise<Appointment[]> {
  const rows = (await getSql()`SELECT * FROM appointments WHERE provider_id = ${providerId} ORDER BY start`) as unknown as Row[];
  return rows.map(toAppointment);
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

const windowCheckedAt = new Map<string, number>();

/**
 * Autorreparación de la ventana de `slots`: el horario configurado de cada
 * profesional (patrón semanal + excepciones) se respeta "para siempre", pero
 * los `slots` se materializan solo `DEFAULT_WINDOW_DAYS` hacia adelante. Si el
 * cron diario no corre (o el deploy no lo soporta), la ventana se agotaría.
 * Por eso, al consultar disponibilidad, si a un profesional activo le queda
 * menos de `MIN_WINDOW_DAYS` generados, se vuelve a rodar la ventana desde hoy.
 * Throttled en memoria (una verificación por profesional cada 10 min).
 */
const dateCheckedAt = new Map<string, number>();
export async function ensureSlotWindow(orgId: string, providerId?: string, date?: string): Promise<void> {
  const sql = getSql();
  const providers = (await sql`
    SELECT id, organization_id FROM providers
    WHERE organization_id = ${orgId} AND active = 1
      AND (${providerId ?? null}::text IS NULL OR id = ${providerId ?? null})`) as unknown as Row[];
  const nowIso = realNowIso();
  const today = nowIso.slice(0, 10);
  const threshold = addDaysStr(today, MIN_WINDOW_DAYS) + "T00:00:00";
  // Un profesional no depende de otro: se reconcilian en paralelo (antes, uno tras otro).
  await Promise.all(
    providers.map(async (p) => {
      const id = p.id as string;
      try {
        // Fecha puntual (sin importar cuán lejos): se reconcilia ese día contra el
        // horario configurado en cada consulta — es barato (un día) y evita
        // datos viejos tras editar el horario. Así la disponibilidad no tiene tope.
        if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today) {
          // Ya reconciliado hace menos de un minuto (la agenda pide el mismo día varias veces seguidas).
          const key = id + "|" + date;
          if (Date.now() - (dateCheckedAt.get(key) ?? 0) < 60_000) return;
          await regenerateProviderSlots(id, p.organization_id as string, {
            fromDate: date,
            nowIso: date === today ? nowIso : date + "T00:00:00",
            days: 1,
          });
          dateCheckedAt.set(key, Date.now());
          return;
        }
        const last = windowCheckedAt.get(id) ?? 0;
        if (Date.now() - last < 10 * 60_000) return;
        windowCheckedAt.set(id, Date.now());
        const [r] = (await sql`SELECT max(start) AS last FROM slots WHERE provider_id = ${id}`) as unknown as Row[];
        if (r?.last && (r.last as string) >= threshold) return;
        // Sin horario configurado (ningún slot nunca) también se intenta: no hace daño si no hay reglas.
        await regenerateProviderSlots(id, p.organization_id as string, { fromDate: today, nowIso });
      } catch (e) {
        // Dos pedidos a la vez regenerando el mismo día: el otro ya lo dejó hecho.
        if ((e as { code?: string }).code !== "23505") throw e;
      }
    }),
  );
}

export async function listOpenSlots(
  orgId: string,
  opts: { providerId?: string; date?: string; minMinutes?: number } = {},
): Promise<Slot[]> {
  await ensureSlotWindow(orgId, opts.providerId, opts.date);
  // Excluye slots de profesionales dados de baja: no se ofrecen turnos nuevos
  // con ellos, aunque sus turnos ya tomados sigan intactos en `appointments`.
  // También excluye horarios que ya pasaron: un slot generado a la mañana no
  // debe seguir ofreciéndose a la tarde solo porque nadie lo regeneró todavía
  // (la regeneración es diaria, no continua) — se compara contra la hora real
  // del sistema en cada consulta, no contra el reloj congelado de la demo.
  const rows = (await getSql()`
    SELECT s.* FROM slots s
    JOIN providers p ON p.id = s.provider_id
    WHERE s.organization_id = ${orgId} AND s.taken = 0 AND p.active = 1 AND s.start >= ${realNowIso()}
      AND (${opts.providerId ?? null}::text IS NULL OR s.provider_id = ${opts.providerId ?? null})
      AND (${opts.date ?? null}::text IS NULL OR substr(s.start, 1, 10) = ${opts.date ?? null})
    ORDER BY s.start`) as unknown as Row[];
  return keepFittingSlots(rows.map(toSlot), opts.minMinutes);
}

/** Solo los slots que tienen, a continuación, los slots libres que una práctica de `minMinutes` necesita. */
function keepFittingSlots(slots: Slot[], minMinutes?: number): Slot[] {
  if (!minMinutes) return slots;
  const free = new Set(slots.map((x) => `${x.providerId}|${x.start}`));
  return slots.filter((x) => {
    const rest = x.breakMinutes ?? 0;
    const n = slotsNeeded(minMinutes, x.durationMinutes, rest);
    for (let k = 1; k < n; k++) {
      if (!free.has(`${x.providerId}|${shiftIso(x.start, k * (x.durationMinutes + rest))}`)) return false;
    }
    return true;
  });
}

/**
 * Próximos horarios libres de varios profesionales de UN consultorio en una sola consulta
 * (en vez de una por profesional): los `perProvider` primeros de cada uno. Con `minMinutes` se
 * leen más candidatos para poder descartar los que no tienen slots seguidos y aun así llenar el cupo.
 */
export async function listOpenSlotsByProvider(
  orgId: string,
  providerIds: string[],
  opts: { date?: string; minMinutes?: number; perProvider: number },
): Promise<Map<string, Slot[]>> {
  const out = new Map<string, Slot[]>(providerIds.map((id) => [id, []]));
  if (providerIds.length === 0) return out;
  await ensureSlotWindow(orgId, undefined, opts.date);
  const cap = opts.minMinutes ? opts.perProvider * 12 : opts.perProvider;
  const rows = (await getSql()`
    SELECT * FROM (
      SELECT s.*, row_number() OVER (PARTITION BY s.provider_id ORDER BY s.start) AS rn
      FROM slots s JOIN providers p ON p.id = s.provider_id
      WHERE s.organization_id = ${orgId} AND s.taken = 0 AND p.active = 1 AND s.start >= ${realNowIso()}
        AND s.provider_id = ANY(${providerIds})
        AND (${opts.date ?? null}::text IS NULL OR substr(s.start, 1, 10) = ${opts.date ?? null})
    ) t
    WHERE rn <= ${cap}
    ORDER BY provider_id, start`) as unknown as Row[];
  const byProvider = new Map<string, Slot[]>();
  for (const r of rows) {
    const slot = toSlot(r);
    byProvider.set(slot.providerId, [...(byProvider.get(slot.providerId) ?? []), slot]);
  }
  for (const [id, list] of byProvider) out.set(id, keepFittingSlots(list, opts.minMinutes).slice(0, opts.perProvider));
  return out;
}

export async function getSlot(id: string): Promise<Slot | undefined> {
  const [r] = (await getSql()`SELECT * FROM slots WHERE id = ${id}`) as unknown as Row[];
  return r ? toSlot(r) : undefined;
}

export async function freeSlotCount(providerId: string, date: string): Promise<number> {
  const [r] = (await getSql()`
    SELECT count(*)::int AS n FROM slots
    WHERE provider_id = ${providerId} AND taken = 0 AND substr(start, 1, 10) = ${date} AND start >= ${realNowIso()}`) as unknown as Row[];
  return Number(r?.n ?? 0);
}

// ---------------------------------------------------------------------------
// Invoices / labs
// ---------------------------------------------------------------------------

export async function getInvoicesForPatient(patientId: string, orgId?: string): Promise<Invoice[]> {
  const sql = getSql();
  const rows = orgId
    ? ((await sql`SELECT * FROM invoices WHERE patient_id = ${patientId} AND organization_id = ${orgId} ORDER BY date`) as unknown as Row[])
    : ((await sql`SELECT * FROM invoices WHERE patient_id = ${patientId} ORDER BY date`) as unknown as Row[]);
  return rows.map(toInvoice);
}

export async function getInvoice(id: string): Promise<Invoice | undefined> {
  const [r] = (await getSql()`SELECT * FROM invoices WHERE id = ${id}`) as unknown as Row[];
  return r ? toInvoice(r) : undefined;
}

export async function getLabResultsForPatient(patientId: string, orgId?: string): Promise<LabResult[]> {
  const sql = getSql();
  const rows = orgId
    ? ((await sql`SELECT * FROM lab_results WHERE patient_id = ${patientId} AND organization_id = ${orgId} ORDER BY date DESC`) as unknown as Row[])
    : ((await sql`SELECT * FROM lab_results WHERE patient_id = ${patientId} ORDER BY date DESC`) as unknown as Row[]);
  return rows.map(toLab);
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function bookSlot(args: {
  organizationId: string;
  patientId: string;
  slotId: string;
  reason: string;
  createdVia?: Appointment["createdVia"];
  /** Práctica elegida y su duración: si dura más que un slot, toma los siguientes contiguos. */
  itemId?: string;
  durationMinutes?: number | null;
}): Promise<Appointment> {
  const sql = getSql();
  const id = uid("apt");
  await sql.begin(async (tx) => {
    const [slot] = (await tx`SELECT * FROM slots WHERE id = ${args.slotId} FOR UPDATE`) as unknown as Row[];
    if (!slot) throw new Error(`El horario ${args.slotId} no existe.`);
    if (Boolean(slot.taken)) throw new Error(`El horario ${args.slotId} ya está ocupado.`);
    if ((slot.start as string) < realNowIso()) throw new Error(`El horario ${args.slotId} ya pasó.`);
    const slotMinutes = Number(slot.duration_minutes);
    const rest = Number(slot.break_minutes ?? 0);
    const n = slotsNeeded(args.durationMinutes, slotMinutes, rest);
    // Todos los slots que cubre la práctica, bloqueados dentro de la misma transacción.
    const starts = Array.from({ length: n }, (_, k) => shiftIso(slot.start as string, k * (slotMinutes + rest)));
    if (n > 1) {
      const covered = (await tx`
        SELECT id, start, taken FROM slots
        WHERE provider_id = ${slot.provider_id as string} AND start IN ${tx(starts)}
        FOR UPDATE`) as unknown as Row[];
      if (covered.length < n || covered.some((c) => Boolean(c.taken))) {
        throw new Error("No hay horarios libres seguidos para la duración de esta práctica.");
      }
    }
    await tx`UPDATE slots SET taken = 1 WHERE provider_id = ${slot.provider_id as string} AND start IN ${tx(starts)}`;
    await tx`
      INSERT INTO appointments (id, organization_id, patient_id, provider_id, start, duration_minutes, reason, status, created_via, item_id)
      VALUES (${id}, ${args.organizationId}, ${args.patientId}, ${slot.provider_id as string}, ${slot.start as string},
              ${n * slotMinutes + (n - 1) * rest}, ${args.reason}, 'scheduled', ${args.createdVia ?? "agent"}, ${args.itemId ?? null})`;
  });
  return (await getAppointment(id))!;
}

/** Deshace una cancelación (si la reprogramación falla): vuelve a tomar los slots que cubría. */
export async function restoreCancelledAppointment(apt: Appointment): Promise<void> {
  const sql = getSql();
  await sql.begin(async (tx) => {
    await tx`UPDATE appointments SET status = 'scheduled' WHERE id = ${apt.id}`;
    await tx`
      UPDATE slots SET taken = 1
      WHERE provider_id = ${apt.providerId} AND start >= ${apt.start}
        AND start < ${shiftIso(apt.start, apt.durationMinutes)}`;
  });
}

export async function cancelAppointmentById(id: string): Promise<Appointment> {
  const sql = getSql();
  const apt = await getAppointment(id);
  if (!apt) throw new Error(`El turno ${id} no existe.`);
  await sql`UPDATE appointments SET status = 'cancelled' WHERE id = ${id}`;
  // Libera todos los slots que cubría el turno (una práctica larga toma varios seguidos).
  await sql`
    UPDATE slots SET taken = 0
    WHERE provider_id = ${apt.providerId} AND start >= ${apt.start}
      AND start < ${shiftIso(apt.start, apt.durationMinutes)}`;
  return (await getAppointment(id))!;
}

/**
 * Scheduled turnos starting within `[windowStart, windowEnd]` (inclusive,
 * same naive local format as `appointments.start`) that haven't had a
 * reminder sent yet. Deliberately not scoped to one organization — the
 * reminders cron sweeps every org in one pass; each appointment still
 * carries its own `organizationId` for the caller to resolve org-specific
 * details (name, address) per row.
 */
export async function appointmentsNeedingReminder(
  windowStart: string,
  windowEnd: string,
): Promise<Appointment[]> {
  const rows = (await getSql()`
    SELECT * FROM appointments
    WHERE status = 'scheduled'
      AND reminder_sent_at IS NULL
      AND start >= ${windowStart}
      AND start <= ${windowEnd}
    ORDER BY start`) as unknown as Row[];
  return rows.map(toAppointment);
}

export async function markReminderSent(id: string): Promise<void> {
  await getSql()`UPDATE appointments SET reminder_sent_at = ${new Date().toISOString()} WHERE id = ${id}`;
}

export async function createPrescriptionRequest(args: {
  organizationId: string;
  patientId: string;
  medication: string;
  decision: "approved" | "denied";
  decidedBy?: string;
  note?: string;
  consultationId?: string;
}): Promise<PrescriptionRequest> {
  const id = uid("rx");
  const requestedAt = new Date().toISOString();
  const status = args.decision === "approved" ? "approved" : "denied";
  await getSql()`
    INSERT INTO prescription_requests (id, organization_id, patient_id, medication, requested_at, status, decided_by, note, consultation_id)
    VALUES (${id}, ${args.organizationId}, ${args.patientId}, ${args.medication}, ${requestedAt}, ${status}, ${args.decidedBy ?? null}, ${args.note ?? null}, ${args.consultationId ?? null})`;
  return {
    id,
    patientId: args.patientId,
    medication: args.medication,
    requestedAt,
    status,
    decidedBy: args.decidedBy,
    note: args.note,
  };
}

export async function recordPatientMessage(
  orgId: string,
  patientId: string,
  body: string,
): Promise<PatientMessage> {
  const id = uid("msg");
  const sentAt = new Date().toISOString();
  await getSql()`
    INSERT INTO patient_messages (id, organization_id, patient_id, body, sent_at)
    VALUES (${id}, ${orgId}, ${patientId}, ${body}, ${sentAt})`;
  return { id, patientId, body, sentAt };
}

export async function refundInvoice(id: string): Promise<Invoice> {
  const inv = await getInvoice(id);
  if (!inv) throw new Error(`La factura ${id} no existe.`);
  await getSql()`UPDATE invoices SET status = 'refunded' WHERE id = ${id}`;
  return (await getInvoice(id))!;
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

export async function listProviderPrices(providerId: string): Promise<PriceItem[]> {
  const rows = (await getSql()`
    SELECT id, label, amount FROM provider_prices WHERE provider_id = ${providerId} ORDER BY label`) as unknown as Row[];
  return rows.map((r) => ({ id: r.id as string, label: r.label as string, amount: Number(r.amount) }));
}

export async function setProviderFee(providerId: string, amount: number): Promise<void> {
  const [p] = (await getSql()`
    UPDATE providers SET default_fee = ${Math.round(amount)} WHERE id = ${providerId} RETURNING organization_id`) as unknown as Row[];
  // El catálogo de precios (billing) manda: se mantiene al día para que el cambio rija.
  if (p) await upsertProviderCatalogPrice(p.organization_id as string, providerId, "consulta", "Consulta", Math.round(amount));
}

export async function addProviderPrice(
  orgId: string,
  providerId: string,
  label: string,
  amount: number,
): Promise<PriceItem> {
  const id = uid("price");
  await getSql()`
    INSERT INTO provider_prices (id, organization_id, provider_id, label, amount)
    VALUES (${id}, ${orgId}, ${providerId}, ${label.trim()}, ${Math.round(amount)})`;
  await upsertProviderCatalogPrice(orgId, providerId, "tratamiento", label.trim(), Math.round(amount));
  return { id, label: label.trim(), amount: Math.round(amount) };
}

export async function priceForReason(providerId: string, reason: string): Promise<number> {
  const fromCatalog = await catalogPriceForReason(providerId, reason);
  if (fromCatalog !== null) return fromCatalog;
  const r = reason.trim().toLowerCase();
  const prices = await listProviderPrices(providerId);
  const match = prices.find(
    (p) => r.includes(p.label.toLowerCase()) || p.label.toLowerCase().includes(r),
  );
  return match ? match.amount : (await getProvider(providerId))?.defaultFee ?? 0;
}

export async function setAppointmentStatus(id: string, status: Appointment["status"]): Promise<void> {
  // Si ya había empezado a atenderse y se cierra como atendido, queda registrado cuándo terminó.
  await getSql()`
    UPDATE appointments SET status = ${status},
      finished_at = CASE WHEN ${status} = 'completed' AND started_at IS NOT NULL THEN COALESCE(finished_at, ${new Date().toISOString()}) ELSE finished_at END
    WHERE id = ${id}`;
}

let lastStaleSweep = 0;

/**
 * Turnos que siguen "programados" una hora después de su inicio y que nadie cerró
 * (ni el médico, ni recepción, ni el paciente) se dan por **ausentes**: dejan de
 * contar como pendientes, de demorar la agenda y de recibir avisos. Se llama
 * "perezosamente" desde las lecturas de agenda (con tope de una vez por minuto).
 */
export async function closeStaleAppointments(force = false): Promise<number> {
  if (!force && Date.now() - lastStaleSweep < 60_000) return 0;
  lastStaleSweep = Date.now();
  const cutoff = shiftIso(realNowIso(), -STALE_APPOINTMENT_MINUTES);
  const sql = getSql();
  const rows = (await sql`
    UPDATE appointments SET status = 'no-show'
    WHERE status = 'scheduled' AND arrived_at IS NULL AND start < ${cutoff}
    RETURNING id`) as unknown as Row[];
  if (rows.length > 0) {
    await sql`UPDATE patient_notices SET resolved = 1 WHERE appointment_id = ANY(${rows.map((r) => r.id as string)})`;
  }
  // Turnos retenidos esperando la seña online que no se pagó a tiempo: se cancelan y se libera el horario.
  const held = (await sql`
    SELECT id FROM appointments WHERE status = 'scheduled' AND payment_hold_until IS NOT NULL AND payment_hold_until < ${realNowIso()}`) as unknown as Row[];
  for (const h of held) {
    await cancelAppointmentById(h.id as string);
    await sql`UPDATE appointments SET payment_hold_until = NULL WHERE id = ${h.id as string}`;
    await sql`UPDATE payment_intents SET status = 'expired' WHERE appointment_id = ${h.id as string} AND status = 'pending'`;
  }
  return rows.length + held.length;
}

/** El paciente llegó: entra a la sala de espera (no cambia el estado del turno). */
export async function markArrived(id: string): Promise<void> {
  await getSql()`UPDATE appointments SET arrived_at = COALESCE(arrived_at, ${new Date().toISOString()}) WHERE id = ${id}`;
}

/** Deshace un cambio de estado: vuelve a "programado". `clearArrival` lo saca también de la sala de espera. */
export async function reopenAppointment(id: string, clearArrival: boolean): Promise<void> {
  await getSql()`
    UPDATE appointments
    SET status = 'scheduled', started_at = NULL, actual_start = NULL, actual_end = NULL, finished_at = NULL,
        arrived_at = CASE WHEN ${clearArrival} THEN NULL ELSE arrived_at END
    WHERE id = ${id}`;
}

export async function setAppointmentPrice(id: string, price: number): Promise<void> {
  await getSql()`UPDATE appointments SET price = ${Math.round(price)} WHERE id = ${id}`;
}

// ---------------------------------------------------------------------------
// Daily reports (per org)
// ---------------------------------------------------------------------------

export interface ProviderDayReport {
  providerId: string;
  providerName: string;
  specialty: string;
  /** Atendidos del día con lo esperado y lo cobrado (señas incluidas). `settled` = tiene un cobro, no solo seña. */
  attended: { appointmentId: string; patient: string; reason: string; time: string; expected: number; charged: number; settled: boolean }[];
  attendedCount: number;
  cancelledCount: number;
  stillScheduled: number;
  /** Cobrado hoy a nombre de este profesional (atenciones, señas, prácticas y ventas). */
  revenue: number;
}

export interface DayReport {
  date: string;
  /** Todo lo cobrado ese día (cobros no anulados), con o sin profesional. */
  clinicRevenue: number;
  /** Lo cobrado sin profesional asignado (ej. una crema vendida en mostrador). */
  otherRevenue: number;
  byMethod: { method: string; total: number }[];
  totalAttended: number;
  /** Atendidos ese día que todavía no se cobraron. */
  unsettledCount: number;
  providers: ProviderDayReport[];
}

/** Caja de un día: los ingresos salen de `charges`; los turnos dan el contexto (atendidos, pendientes). */
export async function buildDayReport(
  orgId: string,
  date: string,
  providerId?: string,
): Promise<DayReport> {
  const providers = providerId
    ? ([await getProvider(providerId)].filter(Boolean) as Provider[])
    : await listProviders(orgId);
  const sql = getSql();
  const [rows, charged, byDay] = await Promise.all([
    sql`SELECT * FROM appointments WHERE organization_id = ${orgId} AND substr(start, 1, 10) = ${date}` as unknown as Promise<Row[]>,
    // Lo cobrado por turno (de cualquier fecha) para los turnos de ese día.
    sql`
      SELECT c.appointment_id, sum(c.total) AS total, bool_or(c.kind = 'cobro') AS settled
      FROM charges c JOIN appointments a ON a.id = c.appointment_id
      WHERE c.organization_id = ${orgId} AND c.status = 'paid' AND substr(a.start, 1, 10) = ${date}
      GROUP BY 1` as unknown as Promise<Row[]>,
    // Lo que entró a caja ese día, por profesional y medio de pago.
    sql`
      SELECT provider_id, method, sum(total) AS total FROM charges
      WHERE organization_id = ${orgId} AND status = 'paid' AND substr(created_at, 1, 10) = ${date}
        AND (${providerId ?? null}::text IS NULL OR provider_id = ${providerId ?? null})
      GROUP BY 1, 2` as unknown as Promise<Row[]>,
  ]);
  const appts = rows.map(toAppointment);
  const byAppt = new Map(charged.map((r) => [r.appointment_id as string, { total: Number(r.total), settled: Boolean(r.settled) }]));
  const revenueOf = (pid: string | null) =>
    byDay.filter((r) => ((r.provider_id as string) ?? null) === pid).reduce((n, r) => n + Number(r.total), 0);

  const perProvider: ProviderDayReport[] = await Promise.all(
    providers.map(async (prov) => {
      const mine = appts.filter((a) => a.providerId === prov.id);
      const attended = mine.filter((a) => a.status === "completed").sort((a, b) => a.start.localeCompare(b.start));
      const attendedRows = await Promise.all(
        attended.map(async (a) => ({
          appointmentId: a.id,
          patient: (await getPatient(a.patientId))?.fullName ?? a.patientId,
          reason: a.reason,
          time: a.start.slice(11, 16),
          expected: a.price,
          charged: byAppt.get(a.id)?.total ?? 0,
          settled: byAppt.get(a.id)?.settled ?? false,
        })),
      );
      return {
        providerId: prov.id,
        providerName: prov.name,
        specialty: prov.specialty,
        attended: attendedRows,
        attendedCount: attended.length,
        cancelledCount: mine.filter((a) => a.status === "cancelled").length,
        stillScheduled: mine.filter((a) => a.status === "scheduled").length,
        revenue: revenueOf(prov.id),
      };
    }),
  );

  const methods = new Map<string, number>();
  for (const r of byDay) methods.set(r.method as string, (methods.get(r.method as string) ?? 0) + Number(r.total));
  return {
    date,
    clinicRevenue: byDay.reduce((n, r) => n + Number(r.total), 0),
    otherRevenue: providerId ? 0 : revenueOf(null),
    byMethod: [...methods].map(([method, total]) => ({ method, total })).sort((a, b) => b.total - a.total),
    totalAttended: perProvider.reduce((s, p) => s + p.attendedCount, 0),
    unsettledCount: perProvider.reduce((s, p) => s + p.attended.filter((a) => !a.settled).length, 0),
    providers: perProvider,
  };
}

export async function saveDailyReport(
  orgId: string,
  date: string,
  providerId: string,
  generatedBy: string,
  payload: unknown,
): Promise<void> {
  await getSql()`
    INSERT INTO daily_reports (organization_id, date, provider_id, generated_at, generated_by, payload)
    VALUES (${orgId}, ${date}, ${providerId}, ${new Date().toISOString()}, ${generatedBy}, ${JSON.stringify(payload)})
    ON CONFLICT (organization_id, date, provider_id)
    DO UPDATE SET generated_at = EXCLUDED.generated_at, generated_by = EXCLUDED.generated_by, payload = EXCLUDED.payload`;
}

export async function getSavedDailyReport(
  orgId: string,
  date: string,
  providerId: string,
): Promise<{ generatedAt: string; generatedBy?: string; payload: unknown } | undefined> {
  const [r] = (await getSql()`
    SELECT * FROM daily_reports WHERE organization_id = ${orgId} AND date = ${date} AND provider_id = ${providerId}`) as unknown as Row[];
  if (!r) return undefined;
  return {
    generatedAt: r.generated_at as string,
    generatedBy: (r.generated_by as string) ?? undefined,
    payload: JSON.parse(r.payload as string),
  };
}

// ---------------------------------------------------------------------------
// Live agenda
// ---------------------------------------------------------------------------

const hm = (iso: string) => iso.slice(11, 16);
const dayOf = (iso: string) => iso.slice(0, 10);

function minutesBetween(a: string, b: string): number {
  return (Date.parse(b.replace(" ", "T")) - Date.parse(a.replace(" ", "T"))) / 60000;
}
function addMinutes(iso: string, min: number): string {
  const d = new Date(iso.replace(" ", "T"));
  d.setMinutes(d.getMinutes() + Math.round(min));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

export async function isBirthday(patientId: string, date: string): Promise<boolean> {
  const p = await getPatient(patientId);
  return Boolean(p && p.dateOfBirth.slice(5) === date.slice(5));
}

async function initialClock(providerId: string, date: string): Promise<string> {
  const [r] = (await getSql()`
    SELECT start FROM appointments
    WHERE provider_id = ${providerId} AND substr(start, 1, 10) = ${date} AND status IN ('scheduled', 'in-progress')
    ORDER BY start LIMIT 1`) as unknown as Row[];
  return (r?.start as string) ?? `${date}T09:00:00`;
}

export async function getClinicClock(providerId: string, date: string): Promise<string> {
  const sql = getSql();
  const [r] = (await sql`SELECT clock FROM clinic_state WHERE date = ${date} AND provider_id = ${providerId}`) as unknown as Row[];
  if (r?.clock) return r.clock as string;
  const c = await initialClock(providerId, date);
  const orgId = (await getProvider(providerId))?.organizationId ?? "";
  await sql`
    INSERT INTO clinic_state (organization_id, date, provider_id, clock)
    VALUES (${orgId}, ${date}, ${providerId}, ${c})
    ON CONFLICT (date, provider_id) DO UPDATE SET clock = EXCLUDED.clock, organization_id = EXCLUDED.organization_id`;
  return c;
}

export async function setClinicClock(providerId: string, date: string, iso: string): Promise<void> {
  const orgId = (await getProvider(providerId))?.organizationId ?? "";
  await getSql()`
    INSERT INTO clinic_state (organization_id, date, provider_id, clock)
    VALUES (${orgId}, ${date}, ${providerId}, ${iso})
    ON CONFLICT (date, provider_id) DO UPDATE SET clock = EXCLUDED.clock, organization_id = EXCLUDED.organization_id`;
}

export interface AgendaEntry {
  appointmentId: string;
  /** Instante real (UTC ISO) en que empezó a atenderse, si ya empezó. */
  startedAt?: string;
  /** Desde cuándo está en la sala de espera (UTC ISO), si recepción lo marcó como llegado. */
  waitingSince?: string;
  /** Avisó que está en camino y todavía no llegó. */
  onTheWay?: boolean;
  patientId: string;
  patientName: string;
  reason: string;
  status: Appointment["status"];
  scheduled: string;
  estimated: string;
  delayMinutes: number;
  isBirthday: boolean;
}

export interface ProviderAgenda {
  providerId: string;
  providerName: string;
  date: string;
  clock: string;
  running: "en horario" | "atrasada" | "adelantada";
  offsetMinutes: number;
  inAttention?: AgendaEntry;
  next?: AgendaEntry;
  upcoming: AgendaEntry[];
  attendedToday: number;
}

export async function providerAgenda(providerId: string, date: string): Promise<ProviderAgenda> {
  await closeStaleAppointments();
  const clock = await getClinicClock(providerId, date);
  const rows = (await getSql()`
    SELECT * FROM appointments WHERE provider_id = ${providerId} AND substr(start, 1, 10) = ${date} ORDER BY start`) as unknown as Row[];
  const appts = rows.map(toAppointment);

  const active = appts.find((a) => a.status === "in-progress");
  const pending = appts.filter((a) => a.status === "scheduled");
  // Los que ya están en la sala de espera pasan primero (por orden de llegada); después, por hora de turno.
  const queue = [
    ...pending.filter((a) => a.arrivedAt).sort((a, b) => ((a.arrivedAt ?? "") < (b.arrivedAt ?? "") ? -1 : 1)),
    ...pending.filter((a) => !a.arrivedAt),
  ];
  const ref = active ?? pending[0];
  const offset = ref ? Math.round(minutesBetween(ref.start, clock)) : 0;
  const late = Math.max(0, offset);

  // Pacientes y profesional en bloque (antes: ficha completa dos veces por turno).
  const [names, prov] = await Promise.all([getPatientNames(appts.map((x) => x.patientId)), getProvider(providerId)]);
  const entry = async (a: Appointment): Promise<AgendaEntry> => {
    const est = addMinutes(a.start, late);
    const pat = names.get(a.patientId);
    return {
      appointmentId: a.id,
      startedAt: a.startedAt,
      waitingSince: a.status === "scheduled" ? a.arrivedAt : undefined,
      onTheWay: a.status === "scheduled" && !a.arrivedAt && Boolean(a.onTheWayAt),
      patientId: a.patientId,
      patientName: pat?.fullName ?? a.patientId,
      reason: a.reason,
      status: a.status,
      scheduled: hm(a.start),
      estimated: hm(est),
      delayMinutes: Math.round(minutesBetween(a.start, est)),
      isBirthday: Boolean(pat && pat.dateOfBirth.slice(5) === date.slice(5)),
    };
  };

  return {
    providerId,
    providerName: prov?.name ?? providerId,
    date,
    clock: hm(clock),
    running: offset > 5 ? "atrasada" : offset < -5 ? "adelantada" : "en horario",
    offsetMinutes: offset,
    inAttention: active ? await entry(active) : undefined,
    next: queue[0] ? await entry(queue[0]) : undefined,
    upcoming: await Promise.all(queue.slice(1).map(entry)),
    attendedToday: appts.filter((a) => a.status === "completed").length,
  };
}

export async function startAttention(appointmentId: string): Promise<Appointment> {
  const a = await getAppointment(appointmentId);
  if (!a) throw new Error(`El turno ${appointmentId} no existe.`);
  if (a.status !== "scheduled") throw new Error(`El turno está ${a.status}, no se puede iniciar.`);
  const clock = await getClinicClock(a.providerId, dayOf(a.start));
  await getSql()`UPDATE appointments SET status = 'in-progress', actual_start = ${clock}, started_at = COALESCE(started_at, ${new Date().toISOString()}) WHERE id = ${appointmentId}`;
  return (await getAppointment(appointmentId))!;
}

/**
 * Registra el fin REAL de la consulta (cuando el médico termina de hablar con el paciente),
 * sin cerrar el turno: cerrarlo y firmar la nota puede pasar mucho después y no debe inflar
 * el tiempo medido. Solo marca si la consulta ya había empezado.
 */
export async function markAttentionEnded(appointmentId: string): Promise<void> {
  await getSql()`
    UPDATE appointments SET finished_at = COALESCE(finished_at, ${new Date().toISOString()})
    WHERE id = ${appointmentId} AND started_at IS NOT NULL`;
}

export async function finishAttention(
  appointmentId: string,
  actualMinutes?: number,
): Promise<Appointment> {
  const a = await getAppointment(appointmentId);
  if (!a) throw new Error(`El turno ${appointmentId} no existe.`);
  const date = dayOf(a.start);
  const startedAt = a.actualStart ?? (await getClinicClock(a.providerId, date));
  const dur = Math.max(1, Math.round(actualMinutes ?? a.durationMinutes));
  const endAt = addMinutes(startedAt, dur);
  // Un turno sin precio (cargado a mano, o anterior a los precios) se cobra al
  // cerrarlo, igual que en markAttended — si no, no suma a la caja del día.
  const price = a.price || (await priceForReason(a.providerId, a.reason));
  await getSql()`
    UPDATE appointments
    SET status = 'completed', actual_end = ${endAt}, actual_start = COALESCE(actual_start, ${startedAt}),
        finished_at = COALESCE(finished_at, ${new Date().toISOString()}), price = ${price}
    WHERE id = ${appointmentId}`;
  await setClinicClock(a.providerId, date, endAt);
  return (await getAppointment(appointmentId))!;
}

/** Patient's next scheduled/in-progress appointment across the given orgs. */
export async function patientNextAppointment(
  patientId: string,
  date: string,
  orgIds: string[],
): Promise<Appointment | undefined> {
  const rows = (await getSql()`
    SELECT * FROM appointments
    WHERE patient_id = ${patientId} AND substr(start, 1, 10) = ${date} AND status IN ('scheduled', 'in-progress')
    ORDER BY start`) as unknown as Row[];
  return rows.map(toAppointment).find((a) => orgIds.includes(a.organizationId));
}

/** Próximo turno del paciente desde `fromIso` (instante local `YYYY-MM-DDThh:mm:ss`), de cualquier día. */
export async function patientUpcomingAppointment(
  patientId: string,
  fromIso: string,
  orgIds: string[],
): Promise<Appointment | undefined> {
  const rows = (await getSql()`
    SELECT * FROM appointments
    WHERE patient_id = ${patientId} AND start >= ${fromIso} AND status IN ('scheduled', 'in-progress')
    ORDER BY start`) as unknown as Row[];
  return rows.map(toAppointment).find((a) => orgIds.includes(a.organizationId));
}

export async function replacePatientNotice(
  orgId: string,
  appointmentId: string,
  patientId: string,
  date: string,
  message: string,
): Promise<void> {
  const sql = getSql();
  await sql`UPDATE patient_notices SET resolved = 1 WHERE appointment_id = ${appointmentId} AND resolved = 0`;
  await sql`
    INSERT INTO patient_notices (id, organization_id, appointment_id, patient_id, date, created_at, message, resolved)
    VALUES (${uid("ntc")}, ${orgId}, ${appointmentId}, ${patientId}, ${date}, ${new Date().toISOString()}, ${message}, 0)`;
}

/** A cuántos pacientes de estos turnos se les avisó hoy un cambio de horario (demora o hueco antes). */
export async function noticedPatientsCount(orgId: string, date: string, appointmentIds: string[]): Promise<number> {
  if (!appointmentIds.length) return 0;
  const [r] = (await getSql()`
    SELECT COUNT(DISTINCT patient_id) AS n FROM patient_notices
    WHERE organization_id = ${orgId} AND date = ${date} AND appointment_id = ANY(${appointmentIds})`) as unknown as Row[];
  return Number(r?.n ?? 0);
}

/** Último turno (ya pasado o de hoy) de cada paciente en el consultorio, para la lista de Pacientes. */
export async function lastAppointmentStarts(orgId: string, patientIds: string[], untilDate: string): Promise<Map<string, string>> {
  if (!patientIds.length) return new Map();
  const rows = (await getSql()`
    SELECT patient_id, MAX(start) AS start FROM appointments
    WHERE organization_id = ${orgId} AND patient_id = ANY(${patientIds})
      AND substr(start, 1, 10) <= ${untilDate} AND status NOT IN ('cancelled', 'no-show')
    GROUP BY patient_id`) as unknown as Row[];
  return new Map(rows.map((r) => [r.patient_id as string, r.start as string]));
}

export async function listPatientNotices(
  patientId: string,
  date: string,
): Promise<{ id: string; message: string; createdAt: string }[]> {
  const rows = (await getSql()`
    SELECT id, message, created_at FROM patient_notices
    WHERE patient_id = ${patientId} AND date = ${date} AND resolved = 0 ORDER BY created_at`) as unknown as Row[];
  return rows.map((r) => ({ id: r.id as string, message: r.message as string, createdAt: r.created_at as string }));
}

export async function resolvePatientNotice(id: string): Promise<void> {
  await getSql()`UPDATE patient_notices SET resolved = 1 WHERE id = ${id}`;
}

export async function clearNoticesForAppointment(appointmentId: string): Promise<void> {
  await getSql()`UPDATE patient_notices SET resolved = 1 WHERE appointment_id = ${appointmentId} AND resolved = 0`;
}

export async function earlierOpeningToday(
  providerId: string,
  date: string,
  beforeHm: string,
): Promise<{ slotId: string; time: string } | undefined> {
  const clockHm = hm(await getClinicClock(providerId, date));
  const rows = (await getSql()`
    SELECT id, start FROM slots
    WHERE provider_id = ${providerId} AND taken = 0 AND substr(start, 1, 10) = ${date} ORDER BY start`) as unknown as Row[];
  for (const r of rows) {
    const t = (r.start as string).slice(11, 16);
    if (t >= clockHm && t < beforeHm) return { slotId: r.id as string, time: t };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Consultas con dictado + órdenes de laboratorio
// ---------------------------------------------------------------------------

export interface TranscriptSegment {
  speaker: "medico" | "paciente" | "?";
  text: string;
  /** Voz según la diarización del servidor ("b3-1" = tramo 3, hablante 1). Pista para el modelo; solo vale dentro del tramo. */
  voice?: string;
}

export interface ClinicalNote {
  motivo: string;
  subjetivo: string;
  /** Antecedentes relevantes que surgieron en la consulta. Opcional: notas viejas no lo tienen. */
  antecedentes?: string;
  examen: string;
  /** Diagnóstico tal como lo dijo el profesional, con código CIE-10 sugerido entre paréntesis. */
  diagnostico?: string;
  plan: string;
  /** "A tener en cuenta": hechos de la consulta o la historia que el profesional no abordó. No es parte de la HC. */
  considerar?: string[];
  /** Sugerencias de la IA para el profesional (ideas, no indicaciones). No son parte de la HC ni las ve el paciente. */
  sugerencias?: ScribeSuggestion[];
}

export interface ScribeSuggestion {
  tipo: "diagnostico" | "pregunta" | "estudio" | "interconsulta";
  texto: string;
  /** Por qué: lo dicho en la consulta o el dato de la historia que la origina. */
  fundamento: string;
  /** Evidencia médica que respalda la idea (fuentes curadas, verificadas en el servidor). Vacía si sale solo de lo dicho o de la ficha. */
  evidencia?: EvidenceCitation[];
}

export interface ConsultationRow {
  id: string;
  organizationId: string;
  providerId: string;
  patientId: string;
  appointmentId?: string;
  status: "draft" | "signed";
  transcript: TranscriptSegment[];
  note: ClinicalNote | null;
  proposals: unknown[];
  executed: string[];
  durationSeconds: number;
  createdBy: string;
  createdAt: string;
  signedBy?: string;
  signedAt?: string;
}

const parseJson = <T>(v: unknown, fallback: T): T => {
  if (typeof v !== "string" || !v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};

const toConsultation = (r: Row): ConsultationRow => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  providerId: r.provider_id as string,
  patientId: r.patient_id as string,
  appointmentId: (r.appointment_id as string | null) ?? undefined,
  status: r.status as ConsultationRow["status"],
  transcript: parseJson(decryptField(r.transcript as string), []),
  note: parseJson<ClinicalNote | null>(decryptField(r.note as string), null),
  proposals: parseJson(r.proposals, []),
  executed: parseJson(r.executed, []),
  durationSeconds: Number(r.duration_seconds ?? 0),
  createdBy: r.created_by as string,
  createdAt: r.created_at as string,
  signedBy: (r.signed_by as string | null) ?? undefined,
  signedAt: (r.signed_at as string | null) ?? undefined,
});

export async function createConsultation(args: {
  organizationId: string;
  providerId: string;
  patientId: string;
  appointmentId?: string;
  createdBy: string;
}): Promise<ConsultationRow> {
  const id = uid("cons");
  await getSql()`
    INSERT INTO consultations (id, organization_id, provider_id, patient_id, appointment_id, created_by, created_at)
    VALUES (${id}, ${args.organizationId}, ${args.providerId}, ${args.patientId}, ${args.appointmentId ?? null},
            ${args.createdBy}, ${new Date().toISOString()})`;
  return (await getConsultation(id))!;
}

export async function getConsultation(id: string): Promise<ConsultationRow | undefined> {
  const [r] = (await getSql()`SELECT * FROM consultations WHERE id = ${id}`) as unknown as Row[];
  return r ? toConsultation(r) : undefined;
}

/** Consultas firmadas de un paciente en un consultorio, hechas por un profesional (historia clínica). Más recientes primero. */
export async function listSignedConsultationsForPatient(
  patientId: string,
  orgId: string,
  providerId: string,
): Promise<ConsultationRow[]> {
  const rows = (await getSql()`
    SELECT * FROM consultations
    WHERE patient_id = ${patientId} AND organization_id = ${orgId} AND provider_id = ${providerId} AND status = 'signed'
    ORDER BY COALESCE(signed_at, created_at) DESC
    LIMIT 200`) as unknown as Row[];
  return rows.map(toConsultation);
}

/** Consultorios del paciente y si cada uno puede ver su historia de los demás. */
export async function listHistorySharing(
  patientId: string,
): Promise<{ organizationId: string; name: string; shareHistory: boolean; changedAt?: string }[]> {
  const rows = (await getSql()`
    SELECT po.organization_id, o.name, po.share_history, po.share_history_changed_at
    FROM patient_organizations po JOIN organizations o ON o.id = po.organization_id
    WHERE po.patient_id = ${patientId}
    ORDER BY o.name`) as unknown as Row[];
  return rows.map((r) => ({
    organizationId: r.organization_id as string,
    name: r.name as string,
    shareHistory: Boolean(r.share_history),
    changedAt: (r.share_history_changed_at as string) ?? undefined,
  }));
}

/** Lo decide solo el paciente. Devuelve false si no pertenece a ese consultorio. */
export async function setHistorySharing(patientId: string, orgId: string, on: boolean): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE patient_organizations
    SET share_history = ${on}, share_history_changed_at = ${new Date().toISOString()}
    WHERE patient_id = ${patientId} AND organization_id = ${orgId}
    RETURNING patient_id`) as unknown as Row[];
  return rows.length > 0;
}

/**
 * Notas firmadas de OTROS consultorios que `viewerOrgId` puede ver: solo si el paciente se lo
 * habilitó a ese consultorio. Más recientes primero.
 */
export async function listSharedConsultationsForPatient(
  patientId: string,
  viewerOrgId: string,
  limit = 10,
): Promise<(ConsultationRow & { organizationName: string; providerName: string; providerSpecialty: string })[]> {
  const rows = (await getSql()`
    SELECT c.*, o.name AS organization_name, p.name AS provider_name, p.specialty AS provider_specialty
    FROM consultations c
    JOIN organizations o ON o.id = c.organization_id
    JOIN providers p ON p.id = c.provider_id
    WHERE c.patient_id = ${patientId} AND c.status = 'signed' AND c.organization_id <> ${viewerOrgId}
      AND EXISTS (
        SELECT 1 FROM patient_organizations po
        WHERE po.patient_id = ${patientId} AND po.organization_id = ${viewerOrgId} AND po.share_history
      )
    ORDER BY COALESCE(c.signed_at, c.created_at) DESC
    LIMIT ${limit}`) as unknown as Row[];
  return rows.map((r) => ({
    ...toConsultation(r),
    organizationName: r.organization_name as string,
    providerName: r.provider_name as string,
    providerSpecialty: r.provider_specialty as string,
  }));
}

export async function createReferral(args: {
  organizationId: string;
  patientId: string;
  fromProviderId: string;
  consultationId?: string;
  specialty: string;
  reason: string;
  summary: string;
  urgency: "normal" | "preferente" | "urgente";
}): Promise<{ id: string }> {
  const id = uid("ref");
  await getSql()`
    INSERT INTO referrals (id, organization_id, patient_id, from_provider_id, consultation_id, specialty, reason, summary, urgency, created_at)
    VALUES (${id}, ${args.organizationId}, ${args.patientId}, ${args.fromProviderId}, ${args.consultationId ?? null},
            ${args.specialty}, ${args.reason}, ${encryptField(args.summary)}, ${args.urgency}, ${new Date().toISOString()})`;
  return { id };
}

/** El borrador abierto de un turno (para retomar si se recarga la página). */
export async function draftConsultationForAppointment(appointmentId: string): Promise<ConsultationRow | undefined> {
  const [r] = (await getSql()`
    SELECT * FROM consultations WHERE appointment_id = ${appointmentId}
    ORDER BY created_at DESC LIMIT 1`) as unknown as Row[];
  return r ? toConsultation(r) : undefined;
}

export async function saveConsultationDraft(
  id: string,
  args: { transcript: TranscriptSegment[]; note: ClinicalNote; proposals: unknown[]; durationSeconds: number },
): Promise<void> {
  await getSql()`
    UPDATE consultations
    SET transcript = ${encryptField(JSON.stringify(args.transcript))}, note = ${encryptField(JSON.stringify(args.note))},
        proposals = ${JSON.stringify(args.proposals)}, duration_seconds = ${Math.round(args.durationSeconds)}
    WHERE id = ${id} AND status = 'draft'`;
}

/**
 * Agrega a la transcripción lo que se transcribió de un tramo de audio, mientras la consulta sigue
 * en curso (borrador sin nota). Así, si se cae la página a mitad de la consulta, no se pierde lo dicho.
 */
export async function appendConsultationTranscript(
  id: string,
  segments: TranscriptSegment[],
  durationSeconds: number,
): Promise<void> {
  if (!segments.length) return;
  const sql = getSql();
  await sql.begin(async (tx) => {
    const [r] = (await tx`
      SELECT transcript FROM consultations
      WHERE id = ${id} AND status = 'draft' AND note IS NULL
      FOR UPDATE`) as unknown as { transcript: string }[];
    if (!r) return;
    const current = parseJson<TranscriptSegment[]>(decryptField(r.transcript), []);
    await tx`
      UPDATE consultations
      SET transcript = ${encryptField(JSON.stringify([...current, ...segments]))},
          duration_seconds = GREATEST(duration_seconds, ${Math.round(durationSeconds)})
      WHERE id = ${id}`;
  });
}

/**
 * Toma la consulta para firmarla: pasa de 'draft' a 'signing' en una sola sentencia. Si dos
 * pedidos de firma llegan juntos (doble clic, dos pestañas, reintento), solo uno la obtiene y
 * las recetas / órdenes / turnos no se emiten dos veces.
 */
export async function claimConsultationForSigning(id: string): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE consultations SET status = 'signing' WHERE id = ${id} AND status = 'draft' RETURNING id`) as unknown as Row[];
  return rows.length > 0;
}

export async function markConsultationSigned(
  id: string,
  args: { note: ClinicalNote; executed: string[]; signedBy: string },
): Promise<void> {
  await getSql()`
    UPDATE consultations
    SET status = 'signed', note = ${encryptField(JSON.stringify(args.note))}, executed = ${JSON.stringify(args.executed)},
        signed_by = ${args.signedBy}, signed_at = ${new Date().toISOString()}
    WHERE id = ${id}`;
}

export async function createLabOrder(args: {
  organizationId: string;
  patientId: string;
  providerId: string;
  consultationId?: string;
  tests: string[];
  indication?: string;
}): Promise<{ id: string }> {
  const id = uid("lab");
  await getSql()`
    INSERT INTO lab_orders (id, organization_id, patient_id, provider_id, consultation_id, tests, indication, created_at)
    VALUES (${id}, ${args.organizationId}, ${args.patientId}, ${args.providerId}, ${args.consultationId ?? null},
            ${JSON.stringify(args.tests)}, ${args.indication ?? ""}, ${new Date().toISOString()})`;
  return { id };
}

/** Primer horario libre del profesional a partir de una fecha (YYYY-MM-DD). */
export async function firstOpenSlotFrom(orgId: string, providerId: string, fromDate: string): Promise<Slot | undefined> {
  const open = await listOpenSlots(orgId, { providerId });
  return open.find((s) => s.start.slice(0, 10) >= fromDate);
}

/** El turno de hoy de este paciente con este profesional, si existe (para no duplicar la atención). */
export async function todaysAppointmentFor(
  providerId: string,
  patientId: string,
  date: string,
): Promise<Appointment | undefined> {
  const [r] = (await getSql()`
    SELECT * FROM appointments
    WHERE provider_id = ${providerId} AND patient_id = ${patientId} AND substr(start, 1, 10) = ${date}
      AND status IN ('in-progress', 'scheduled')
    ORDER BY (status = 'in-progress') DESC, start LIMIT 1`) as unknown as Row[];
  return r ? toAppointment(r) : undefined;
}

/**
 * Registra una atención que se hizo sin turno (sobreturno / consulta abierta
 * desde la Consulta): queda como turno `completed`, con precio, para que cuente
 * en la agenda del día y en la caja. No ocupa ningún slot.
 */
export async function recordWalkInAttention(args: {
  organizationId: string;
  providerId: string;
  patientId: string;
  reason: string;
  startedAt: string;
  endedAt: string;
}): Promise<Appointment> {
  const id = uid("apt");
  const minutes = Math.max(1, Math.round((Date.parse(args.endedAt) - Date.parse(args.startedAt)) / 60000));
  const price = await priceForReason(args.providerId, args.reason);
  await getSql()`
    INSERT INTO appointments (id, organization_id, patient_id, provider_id, start, duration_minutes, reason, status,
                              price, actual_start, actual_end, created_via)
    VALUES (${id}, ${args.organizationId}, ${args.patientId}, ${args.providerId}, ${args.startedAt}, ${minutes},
            ${args.reason}, 'completed', ${price}, ${args.startedAt}, ${args.endedAt}, 'front-desk')`;
  return (await getAppointment(id))!;
}

// ---------------------------------------------------------------------------
// Web Push (PWA) — suscripciones por dispositivo
// ---------------------------------------------------------------------------

export interface PushSub {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function savePushSubscription(userId: string, sub: PushSub, userAgent = ""): Promise<void> {
  await getSql()`
    INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
    VALUES (${uid("push")}, ${userId}, ${sub.endpoint}, ${sub.p256dh}, ${sub.auth}, ${userAgent.slice(0, 200)}, ${new Date().toISOString()})
    ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`;
}

export async function deletePushSubscription(endpoint: string, userId?: string): Promise<void> {
  await getSql()`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint} AND (${userId ?? null}::text IS NULL OR user_id = ${userId ?? null})`;
}

/** Dispositivos suscriptos de la persona con esa ficha de paciente. */
export async function listPushSubscriptionsForPatient(patientId: string): Promise<PushSub[]> {
  const rows = (await getSql()`
    SELECT s.endpoint, s.p256dh, s.auth FROM push_subscriptions s
    JOIN users u ON u.id = s.user_id
    WHERE u.patient_id = ${patientId}`) as unknown as Row[];
  return rows.map((r) => ({ endpoint: r.endpoint as string, p256dh: r.p256dh as string, auth: r.auth as string }));
}

export async function countPushSubscriptionsForUser(userId: string): Promise<number> {
  const [r] = (await getSql()`SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = ${userId}`) as unknown as Row[];
  return Number(r?.n ?? 0);
}

// ---------------------------------------------------------------------------
// Estadísticas de duración REAL de atención (por médico y por motivo)
// ---------------------------------------------------------------------------

export interface DurationStat {
  providerId: string;
  providerName: string;
  /** Consultas con inicio y fin medidos que entran en el cálculo. */
  count: number;
  avgMinutes: number;
  medianMinutes: number;
  /** Promedio de lo que se agenda para ese médico (para comparar con la realidad). */
  scheduledMinutes: number;
  byReason: { reason: string; count: number; avgMinutes: number }[];
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Cuánto tarda de verdad cada médico en atender, a partir de `started_at`/`finished_at`
 * (medidos al abrir y cerrar la consulta). Se descartan duraciones de < 1 min o > 4 h
 * (consultas abiertas por error o olvidadas) para no ensuciar el promedio.
 */
export async function attentionStats(
  orgId: string,
  opts: { providerId?: string; days?: number } = {},
): Promise<DurationStat[]> {
  const cutoff = new Date(Date.now() - (opts.days ?? 90) * 86_400_000).toISOString();
  const rows = (await getSql()`
    SELECT a.provider_id, p.name AS provider_name, a.reason, a.duration_minutes,
           extract(epoch FROM (a.finished_at::timestamptz - a.started_at::timestamptz)) / 60 AS mins
    FROM appointments a JOIN providers p ON p.id = a.provider_id
    WHERE a.organization_id = ${orgId} AND a.status = 'completed'
      AND a.started_at IS NOT NULL AND a.finished_at IS NOT NULL AND a.finished_at >= ${cutoff}
      AND (${opts.providerId ?? null}::text IS NULL OR a.provider_id = ${opts.providerId ?? null})`) as unknown as Row[];

  const by = new Map<string, { name: string; mins: number[]; sched: number[]; reasons: Map<string, number[]> }>();
  for (const r of rows) {
    const mins = Number(r.mins);
    if (!(mins >= 1 && mins <= 240)) continue;
    const id = r.provider_id as string;
    if (!by.has(id)) by.set(id, { name: r.provider_name as string, mins: [], sched: [], reasons: new Map() });
    const g = by.get(id)!;
    g.mins.push(mins);
    g.sched.push(Number(r.duration_minutes));
    const reason = (r.reason as string) || "Consulta";
    g.reasons.set(reason, [...(g.reasons.get(reason) ?? []), mins]);
  }
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return [...by.entries()]
    .map(([providerId, g]) => ({
      providerId,
      providerName: g.name,
      count: g.mins.length,
      avgMinutes: Math.round(avg(g.mins) * 10) / 10,
      medianMinutes: Math.round(median(g.mins) * 10) / 10,
      scheduledMinutes: Math.round(avg(g.sched)),
      byReason: [...g.reasons.entries()]
        .map(([reason, xs]) => ({ reason, count: xs.length, avgMinutes: Math.round(avg(xs) * 10) / 10 }))
        .sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.count - a.count);
}
