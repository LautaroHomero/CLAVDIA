// Domain model for a small medical practice, backed by SQLite (see src/lib/db).

export type ISODate = string; // "2026-09-14"
export type ISODateTime = string; // "2026-09-14T10:30:00"

export type Role = "medico" | "recepcion" | "paciente";
export type StaffRole = "medico" | "recepcion";

export interface Organization {
  id: string;
  name: string;
  slug: string;
  address: string;
  city: string;
  hours: string;
  phone: string;
  /** Sender number for this org's WhatsApp notices (E.164); "" = WhatsApp off for this org. */
  whatsappFrom: string;
  /** Si los pacientes pueden reservar turnos por su cuenta en este consultorio. */
  patientBooking: PatientBooking;
  /** User ids who administer this org. Default: whoever creates it; an admin can add others. */
  adminIds: string[];
}

export interface OrgRef {
  id: string;
  name: string;
  /** Rol de la persona del equipo en ese consultorio (selector de consultorio). */
  role?: StaffRole;
  canAdmin?: boolean;
}

/** A staff user's active organization for the session. */
export interface StaffOrg extends OrgRef {
  role: StaffRole;
  providerId?: string; // for medico
  specialty?: string;
  /** May onboard professionals and manage the org (secretaría, or the org's founder). */
  canAdmin: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  dni: string;
  phone: string;
  role: Role;
  patientId?: string;
  /** Ms epoch: las sesiones emitidas antes de este momento están revocadas. */
  sessionsValidAfter?: number;
  /** Segundo factor activado (TOTP). */
  mfaEnabled?: boolean;
}

/**
 * Who is talking to the agent — rehydrated from the session on every request.
 * `activeOrg` is set for staff (the org they chose at login). Patients operate
 * across all `orgs` they belong to.
 */
export interface Actor {
  userId: string;
  name: string;
  role: Role;
  patientId?: string;
  activeOrg?: StaffOrg;
  orgs: OrgRef[];
}

export interface Patient {
  id: string;
  fullName: string;
  dni: string;
  dateOfBirth: ISODate;
  phone: string;
  email: string;
  /** Lo que se muestra: "OSDE 310", "Particular". */
  coverage: string;
  /** La obra social reconocida en `coverage` (catálogo de `insurers`); null = particular o no reconocida. */
  insurerId?: string | null;
  insurancePlan?: string;
  /** Número de afiliado. */
  insuranceMember?: string;
  allergies: string[];
  activeConditions: string[];
  medications: Medication[];
  notes?: string;
}

export interface Medication {
  name: string;
  dose: string;
  lastPrescribed: ISODate;
  chronic: boolean;
}

export type AppointmentStatus = "scheduled" | "in-progress" | "cancelled" | "completed" | "no-show" | "left";

export interface Appointment {
  id: string;
  organizationId: string;
  patientId: string;
  providerId: string;
  start: ISODateTime;
  durationMinutes: number;
  reason: string;
  /** Práctica elegida del catálogo (catalog_items); undefined = motivo libre / turno histórico. */
  itemId?: string;
  status: AppointmentStatus;
  price: number; // ARS, resolved at scheduling time
  actualStart?: ISODateTime; // set when the professional starts the visit
  actualEnd?: ISODateTime;
  /** Instantes REALES (UTC ISO) en que empezó y terminó la consulta: base de las estadísticas de duración. */
  startedAt?: string;
  finishedAt?: string;
  /** Cuándo llegó al consultorio (sala de espera). Solo tiene sentido mientras el turno está "scheduled". */
  arrivedAt?: string;
  /** El paciente avisó desde la app que está en camino (UTC ISO). */
  onTheWayAt?: string;
  /** Retenido esperando la seña online hasta esta hora local; si vence sin pago se libera. */
  paymentHoldUntil?: ISODateTime;
  createdVia: "agent" | "front-desk";
}

export interface Provider {
  id: string;
  organizationId: string;
  name: string;
  specialty: string;
  roomLabel: string;
  defaultFee: number; // ARS per standard consultation
  active: boolean; // false = dado de baja: fuera de la agenda, historial intacto
}

export interface CatalogItem {
  id: string;
  label: string;
  amount: number;
}

/** One bookable time window, 'HH:MM' bounds. */
export interface TimeWindow {
  startTime: string;
  endTime: string;
}

/** One franja of a professional's recurring weekly pattern. */
export interface ScheduleRule extends TimeWindow {
  id: string;
  providerId: string;
  weekday: number; // 0=domingo … 6=sábado (Date#getDay())
}

/**
 * A specific date's schedule, overriding the weekly pattern entirely for
 * that date — either its own franjas, or `closed: true` (no atiende).
 */
export interface ScheduleOverride {
  date: ISODate;
  providerId: string;
  closed: boolean;
  windows: TimeWindow[]; // empty when closed
}

/** Who may change appointments on a professional's agenda by hand. */
export type WhoCanChange = "anyone" | "staff_only";
/** What happens to a patient's manual change requested with < 24 h notice. */
export type LateChangePolicy = "direct" | "needs_approval";

/** `off`: solo el personal reserva. `open`: el paciente reserva directo. */
export type PatientBooking = "off" | "open";

export interface ProviderSettings {
  whoCanChange: WhoCanChange;
  lateChangePolicy: LateChangePolicy;
  /** Override del profesional; `null` hereda del consultorio. Solo puede restringir. */
  patientBooking: PatientBooking | null;
}

export type ChangeRequestKind = "cancel" | "reschedule";
export type ChangeRequestStatus = "pending" | "approved" | "rejected";

export interface AppointmentChangeRequest {
  id: string;
  organizationId: string;
  appointmentId: string;
  providerId: string;
  patientId: string;
  kind: ChangeRequestKind;
  newSlotId?: string;
  reason?: string;
  requestedBy: string;
  createdAt: ISODateTime;
  status: ChangeRequestStatus;
  decidedBy?: string;
  decidedAt?: ISODateTime;
}

export interface Slot {
  id: string;
  providerId: string;
  start: ISODateTime;
  durationMinutes: number;
  /** Descanso que sigue a este horario. */
  breakMinutes?: number;
  taken: boolean;
}

export type InvoiceStatus = "paid" | "unpaid" | "refunded";

export interface Invoice {
  id: string;
  organizationId: string;
  patientId: string;
  date: ISODate;
  concept: string;
  amount: number; // ARS
  status: InvoiceStatus;
}

export interface LabResult {
  id: string;
  patientId: string;
  date: ISODate;
  panel: string;
  status: "pending-review" | "reviewed";
  summary: string;
}

export interface PrescriptionRequest {
  id: string;
  patientId: string;
  medication: string;
  requestedAt: ISODateTime;
  status: "awaiting-doctor" | "approved" | "denied";
  decidedBy?: string;
  note?: string;
}

export interface PatientMessage {
  id: string;
  patientId: string;
  body: string;
  sentAt: ISODateTime;
}
