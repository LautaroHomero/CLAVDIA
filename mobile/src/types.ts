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
  | { ok: true; actor: Actor; token: string; needsOrg?: undefined }
  | { ok: true; needsOrg: true; organizations: { id: string; name: string; role: Role }[] };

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

export type PatientAgenda =
  | {
      role: "paciente";
      hasVisit: false;
      next: { start: string; reason?: string; provider?: string; organization?: string } | null;
      notices: string[];
    }
  | {
      role: "paciente";
      hasVisit: true;
      organization: string;
      provider: string;
      appointmentId: string;
      reason: string;
      start: string;
      scheduled: string | null;
      estimated: string | null;
      delayMinutes: number;
      inProgress: boolean;
      notices: string[];
    };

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
