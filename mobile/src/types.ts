// Formas de las respuestas del backend que usa la app. Espejo de los route handlers.

export type Role = "medico" | "recepcion" | "paciente";

export interface Actor {
  userId: string;
  name: string;
  role: Role;
  patientId?: string;
  activeOrg?: { id: string; name: string; role: Role; providerId?: string; specialty?: string };
  orgs: { id: string; name: string }[];
}

export type LoginResponse =
  | { ok: true; actor: Actor; token: string; needsOrg?: undefined; mfaRequired?: undefined }
  | { ok: true; needsOrg: true; organizations: { id: string; name: string; role: Role }[]; mfaRequired?: undefined }
  | { ok: true; mfaRequired: true; needsOrg?: undefined };

export interface CalendarItem {
  id: string;
  start: string;
  time: string;
  who: string;
  reason: string;
  organization?: string;
  address?: string;
  status: string;
  birthday: boolean;
  estimated?: string;
}
export interface CalendarDay {
  date: string;
  label: string;
  items: CalendarItem[];
  free?: number;
}
export interface CalendarResponse {
  role: Role;
  title?: string;
  days: CalendarDay[];
}

/** Turno retenido esperando la seña online. */
export interface PendingDeposit {
  appointmentId: string;
  start: string;
  reason: string;
  holdUntil: string;
}

export type PatientAgenda =
  | {
      role: "paciente";
      hasVisit: false;
      pendingDeposits?: PendingDeposit[];
      next: {
        appointmentId: string;
        organizationId: string;
        /** Link de un toque (web): confirmar, "no puedo ir" y pre-consulta. */
        link: string;
        start: string;
        reason?: string;
        provider?: string;
        organization?: string;
      } | null;
      notices: string[];
    }
  | {
      role: "paciente";
      hasVisit: true;
      pendingDeposits?: PendingDeposit[];
      organization: string;
      provider: string;
      appointmentId: string;
      reason: string;
      start: string;
      scheduled: string | null;
      estimated: string | null;
      delayMinutes: number;
      inProgress: boolean;
      onTheWay?: boolean;
      arrived?: boolean;
      canCancel?: boolean;
      notices: string[];
    };

/** Turno del paciente con lo que puede hacer con él (GET /api/system). */
export interface PatientCalItem {
  appointmentId: string;
  time: string;
  who: string;
  reason: string;
  status: string;
  providerId: string;
  organizationId: string;
  startIso: string;
  manage: { canCancel: boolean; canReschedule: boolean; needsApproval: boolean; blockedReason: string | null };
}
export interface PatientSystem {
  role: "paciente";
  calendar: { days: { date: string; label: string; items: PatientCalItem[] }[] };
  /** Pedidos de cambio esperando al profesional. */
  changeRequests: { id: string; kind: "cancel" | "reschedule"; providerName: string; currentStart: string | null }[];
}

export interface OpenSlot {
  slotId: string;
  start: string;
  providerId?: string;
}

export interface AgendaEntry {
  appointmentId: string;
  patientName: string;
  reason: string;
  status: string;
  scheduled: string;
  estimated: string;
  delayMinutes: number;
  isBirthday: boolean;
  waitingSince?: string;
}
export interface MedicoAgenda {
  role: "medico";
  organization: string;
  clock: string;
  running: "en horario" | "atrasada" | "adelantada";
  offsetMinutes: number;
  attendedToday: number;
  inAttention: AgendaEntry | null;
  next: AgendaEntry | null;
  upcoming: AgendaEntry[];
  briefing: string | null;
}

export interface HistoryResponse {
  visits: { id: string; date: string; time: string; reason: string; status: string; professional: string; organization: string }[];
  labs: { id: string; date: string; panel: string; reviewed: boolean; summary: string }[];
  medications: { name: string; dose: string; chronic: boolean }[];
}

export interface Indication {
  id: string;
  kind: "mensaje" | "receta" | "orden" | "derivacion";
  date: string;
  provider: string | null;
  title: string;
  body: string;
  organization: string;
}

export interface SearchSlot {
  slotId: string;
  start: string;
  durationMinutes: number;
}
export interface SearchProvider {
  providerId: string;
  name: string;
  specialty: string;
  items: { itemId: string; name: string; amount: number; durationMinutes: number | null }[];
  slots: SearchSlot[];
}
export interface SearchOrg {
  organizationId: string;
  name: string;
  address: string;
  city: string;
  providers: SearchProvider[];
}

// --- Consulta (espejo de src/lib/domain/consultation.ts y repo.ts) ---

export interface TranscriptSegment {
  speaker: "medico" | "paciente" | "?";
  text: string;
  voice?: string;
}

export interface ClinicalNote {
  motivo: string;
  subjetivo: string;
  antecedentes?: string;
  examen: string;
  diagnostico?: string;
  plan: string;
  considerar?: string[];
  sugerencias?: { tipo: "diagnostico" | "pregunta" | "estudio" | "interconsulta"; texto: string; fundamento: string }[];
}

export interface RxAlert {
  kind: "alergia" | "interaccion";
  severity: "alta" | "moderada";
  message: string;
}

export type Proposal =
  | { id: string; kind: "rx"; title: string; detail: string; alerts?: RxAlert[] }
  | { id: string; kind: "lab"; title: string; detail: string }
  | { id: string; kind: "turno"; title: string; detail: string; slotId: string | null }
  | { id: string; kind: "msg"; title: string; detail: string; body: string }
  | { id: string; kind: "ficha"; title: string; detail: string }
  | { id: string; kind: "deriv"; title: string; detail: string; summary: string };

export interface ConsultationView {
  consultation: {
    id: string;
    status: "draft" | "signed";
    transcript: TranscriptSegment[];
    durationSeconds: number;
    note: ClinicalNote | null;
    proposals: Proposal[];
    executed: string[];
  };
  stt: "server" | "browser";
  patient?: {
    id: string;
    fullName: string;
    age: number;
    coverage: string;
    allergies: string[];
    conditions: string[];
    medications: string[];
  };
  appointment?: { id: string; time: string; reason: string; status: string };
  history: {
    visits: { date: string; who: string; shared: boolean; motivo: string; diagnostico: string; plan: string }[];
    labs: { date: string; panel: string; summary: string; reviewed: boolean }[];
  };
  intake: Record<string, string | undefined> | null;
}

// --- Pacientes (vista del profesional) ---

export interface PatientHit {
  patientId: string;
  fullName: string;
  dni: string;
  phone?: string;
  email?: string;
  coverage?: string;
  lastVisit: string;
}

export interface PatientFicha {
  id: string;
  fullName: string;
  dni: string;
  dateOfBirth?: string;
  phone?: string;
  email?: string;
  coverage?: string;
  allergies: string[];
  activeConditions: string[];
  notes: string;
  medications: { id: string; name: string; dose: string; chronic: boolean }[];
}

export interface SignedVisit {
  id: string;
  signedAt: string;
  reason: string;
  note: ClinicalNote | null;
  executed: string[];
}
