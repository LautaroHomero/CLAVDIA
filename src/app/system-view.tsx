"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Actor, ProviderSettings } from "@/lib/domain/types";
import { SPECIALTIES } from "@/lib/domain/specialties";
import { MonthCalendar } from "./system-calendar";
import { PatientsPanel } from "./system-patients";
import { PracticasPanel } from "./practicas-panel";
import { ProviderScheduleCard } from "./schedule-editor";
import { initials, Pill, SECTION_TITLE as SECTION_LABEL } from "./ui";
import {
  BTN,
  BTN_DARK,
  CalRow,
  CARD,
  DurationStatsCard,
  type CalRowItem,
  FIELD,
  fmtDateTime,
  PatientPicker,
  type PatientHit,
  SlotPicker,
} from "./system-shared";

type StaffView = "calendario" | "lista" | "pacientes" | "profesionales" ;
const STAFF_VIEW_KEY = "clavdia_sistema_view";

interface CalItem extends CalRowItem {
  startIso: string;
}
type CalData = { title: string; days: { date: string; label: string; items: CalItem[] }[] };

interface ChangeReq {
  id: string;
  kind: "cancel" | "reschedule";
  patientName: string;
  providerName: string;
  reason?: string;
  requestedBy: string;
  createdAt: string;
  currentStart: string | null;
  appointmentStatus: string | null;
}

type SystemData =
  | {
      role: "staff";
      organization: { name: string; address: string; city: string; hours: string; phone: string } | null;
      me: {
        userId: string;
        name: string;
        role: "medico" | "recepcion";
        specialty: string | null;
        providerId: string | null;
        canAdmin: boolean;
      };
      providers: { id: string; name: string; specialty: string; roomLabel: string; active: boolean }[];
      calendar: CalData;
      providerSettings: ProviderSettings | null;
      changeRequests: ChangeReq[];
    }
  | {
      role: "paciente";
      profile: {
        fullName: string;
        dni: string;
        dateOfBirth: string;
        coverage: string;
        phone: string;
        email: string;
        allergies: string[];
        activeConditions: string[];
        medications: { name: string; dose: string; chronic: boolean }[];
        orgs: string[];
      };
      orgs: { id: string; name: string }[];
      calendar: CalData;
      changeRequests: ChangeReq[];
    };

// ---------------------------------------------------------------------------

export type SystemSection = "agenda" | "pacientes" | "equipo" | "consultorio";

const SECTION_TITLE: Record<SystemSection, string> = {
  agenda: "Agenda",
  pacientes: "Pacientes",
  equipo: "Equipo",
  consultorio: "Mi consultorio",
};

export function SystemView({ actor, section = "agenda" }: { actor: Actor; section?: SystemSection }) {
  const [data, setData] = useState<SystemData | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [agendaMode, setAgendaMode] = useState<"calendario" | "lista">("calendario");
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadRef = useRef<() => void>(() => {});

  useEffect(() => {
    const restore = () => {
      try {
        const v = localStorage.getItem(STAFF_VIEW_KEY);
        if (v === "calendario" || v === "lista") setAgendaMode(v);
      } catch {
        /* ignore */
      }
    };
    restore();
  }, []);

  function changeAgendaMode(v: "calendario" | "lista") {
    setAgendaMode(v);
    try {
      localStorage.setItem(STAFF_VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/system", { cache: "no-store" });
        if (alive && r.ok) setData(await r.json());
      } catch {
        /* ignore */
      }
    };
    reloadRef.current = load;
    load();
    // Sin consultar con la pestaña oculta; al volver se refresca enseguida.
    const id = setInterval(() => {
      if (!document.hidden) load();
    }, 5000);
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [actor.activeOrg?.id]);

  const load = useCallback(() => reloadRef.current(), []);

  const notify = useCallback((msg: string) => {
    setFlash(msg);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 4000);
  }, []);

  const done = useCallback(
    (msg: string) => {
      notify(msg);
      load();
    },
    [notify, load],
  );

  const isStaff = actor.role !== "paciente";
  // La agenda en calendario trae su propio panel lateral (resumen del día, nuevo turno, detalle).
  const sidePanel = section === "agenda" && agendaMode === "lista";
  const staffView: StaffView =
    section === "pacientes" ? "pacientes" : section === "equipo" ? "profesionales" : agendaMode;

  // Paciente: su calendario + ficha, dentro de la columna móvil.
  if (!isStaff) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto md:flex-row">
        <section className="flex flex-col overflow-hidden md:min-h-0 md:flex-1">
          <header className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3 pt-2">
            <h2 className="font-display text-[24px] font-medium leading-tight tracking-[-.01em]">{data?.calendar.title ?? "Mis turnos"}</h2>
            {data && <NewAppointmentButton data={data} onDone={done} />}
          </header>
          {flash && <p className="border-b border-neutral-800 bg-bg px-5 py-2 text-[12px] text-neutral-300">{flash}</p>}
          <div className="flex-1 overflow-y-auto px-1 py-2">
            {!data ? (
              <p className="text-[13px] text-muted">Cargando…</p>
            ) : (
              <ListCalendar data={data.calendar} showProvider={false} onDone={done} />
            )}
          </div>
        </section>
        <div className="flex w-full flex-col gap-4 md:w-80">
          {data?.role === "paciente" && (
            <>
              <PatientProfile p={data.profile} />
              {data.changeRequests.length > 0 && <PatientChangeRequests items={data.changeRequests} />}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] ${sidePanel ? "lg:grid-cols-[minmax(0,1fr)_360px]" : ""}`}
    >
      <main className="flex min-h-0 min-w-0 flex-col">
        <header className="flex shrink-0 flex-wrap items-end gap-3.5 px-7 pb-2 pt-7 sm:px-10">
          <div className="flex min-w-0 flex-col">
            <h2 className="font-display text-[26px] font-medium leading-tight tracking-[-.01em]">{SECTION_TITLE[section]}</h2>
            <span className="mt-1.5 truncate text-[14px] text-neutral-400">
              {actor.activeOrg?.name}
            </span>
          </div>
          <span className="flex-1" />
          {section === "agenda" && (
            <div className="flex rounded-md border border-neutral-800 p-0.5 text-[12.5px]">
              {(["calendario", "lista"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => changeAgendaMode(v)}
                  className={`touch-lg rounded-[6px] px-3 py-[5px] capitalize transition-colors ${
                    agendaMode === v ? "bg-accent-900 text-accent-200" : "text-neutral-400 hover:text-fg"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          )}
          {data && section === "agenda" && agendaMode === "lista" && <NewAppointmentButton data={data} onDone={done} />}
        </header>

        {flash && (
          <p className="animate-cl-in border-b border-neutral-800 bg-surface px-7 py-2 text-[12.5px] text-neutral-300">
            {flash}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6 sm:px-10">
          {!data ? (
            <p className="text-[13px] text-muted">Cargando…</p>
          ) : data.role === "staff" && section === "consultorio" ? (
            <div className="mx-auto flex max-w-[860px] flex-col gap-4">
              <StaffSidePanel data={data} onDone={done} />
              {data.me.canAdmin && (
                <>
                  <PatientBookingPanel onDone={done} />
                  <WhatsAppPanel onDone={done} />
                  <PracticasPanel onDone={done} />
                </>
              )}
            </div>
          ) : data.role === "staff" && staffView === "calendario" ? (
            <MonthCalendar role={data.me.role} onDone={done} />
          ) : data.role === "staff" && staffView === "pacientes" ? (
            <PatientsPanel onDone={done} />
          ) : data.role === "staff" && staffView === "profesionales" && data.me.canAdmin ? (
            <ProfesionalesPanel data={data} onDone={done} />
          ) : (
            <ListCalendar data={data.calendar} showProvider onDone={done} />
          )}
        </div>
      </main>

      {sidePanel && (
        <aside className="hidden min-h-0 flex-col gap-4 overflow-y-auto border-l border-neutral-800 px-[18px] py-5 lg:flex">
          {data?.role === "staff" && <StaffSidePanel data={data} onDone={done} />}
        </aside>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// List view
// ---------------------------------------------------------------------------

function ListCalendar({
  data,
  showProvider,
  onDone,
}: {
  data: CalData;
  showProvider: boolean;
  onDone: (msg: string) => void;
}) {
  if (data.days.length === 0) return <p className="text-[13px] text-muted">No hay turnos agendados.</p>;
  return (
    <div className="space-y-5">
      {data.days.map((d) => (
        <div key={d.date} className="space-y-2">
          <p className="text-[12px] font-medium uppercase tracking-wide capitalize text-muted">{d.label}</p>
          <div className="space-y-1.5">
            {d.items.map((it) => (
              <CalRow key={it.appointmentId} it={it} showProvider={showProvider} onDone={onDone} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}


function NewAppointmentButton({ data, onDone }: { data: SystemData; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={BTN_DARK} onClick={() => setOpen((v) => !v)}>
        {open ? "Cerrar" : "+ Nuevo turno"}
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-[70vh] overflow-y-auto rounded-xl border border-hairline bg-surface p-4 shadow-card">
          <BookingForm
            data={data}
            onClose={() => setOpen(false)}
            onDone={(msg) => {
              setOpen(false);
              onDone(msg);
            }}
          />
        </div>
      )}
    </>
  );
}

function BookingForm({
  data,
  onClose,
  onDone,
}: {
  data: SystemData;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const isPatient = data.role === "paciente";
  const orgs = isPatient ? data.orgs : [];
  const [orgId, setOrgId] = useState(orgs[0]?.id ?? "");
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const readyToPickSlot = isPatient ? orgs.length <= 1 || !!orgId : !!patient;

  async function book(slotId: string) {
    setBusy(true);
    setError("");
    try {
      const body: Record<string, unknown> = { slotId, reason: reason.trim() || undefined };
      if (isPatient) {
        if (orgId) body.organizationId = orgId;
      } else if (patient) {
        body.patientId = patient.patientId;
      }
      const r = await fetch("/api/appointments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo agendar.");
        return;
      }
      onDone(`Turno agendado: ${fmtDateTime(d.appointment?.start)}.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium text-ink">Nuevo turno</p>
        <button className="text-[12px] text-muted hover:text-ink" onClick={onClose}>
          cerrar
        </button>
      </div>

      {isPatient && orgs.length > 1 && (
        <select value={orgId} onChange={(e) => setOrgId(e.target.value)} className={FIELD}>
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      )}

      {!isPatient && <PatientPicker selected={patient} onSelect={setPatient} autoFocus />}

      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Motivo (opcional)"
        className={FIELD}
      />

      {readyToPickSlot ? (
        <SlotPicker
          organizationId={isPatient ? orgId || undefined : undefined}
          disabled={busy}
          onPick={book}
          showProvider
        />
      ) : (
        <p className="text-[12px] text-muted">
          {isPatient ? "Elegí el consultorio." : "Elegí un paciente para ver los horarios."}
        </p>
      )}

      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Staff side panel
// ---------------------------------------------------------------------------

function StaffSidePanel({
  data,
  onDone,
}: {
  data: Extract<SystemData, { role: "staff" }>;
  onDone: (msg: string) => void;
}) {
  const roleLabel = data.me.role === "medico" ? data.me.specialty ?? "Médico/a" : "Recepción";

  return (
    <>
      {data.organization && (
        <aside className={CARD}>
          <h3 className="text-[14px] font-medium tracking-tight text-ink">Consultorio</h3>
          <div className="space-y-1 text-[13px]">
            <p className="font-medium text-ink">{data.organization.name}</p>
            <InfoRow
              label="Dirección"
              value={[data.organization.address, data.organization.city].filter(Boolean).join(", ")}
            />
            <InfoRow label="Horarios" value={data.organization.hours} />
            <InfoRow label="Teléfono" value={data.organization.phone} />
          </div>
        </aside>
      )}
      <aside className={CARD}>
        <h3 className="text-[14px] font-medium tracking-tight text-ink">Mi perfil</h3>
        <div className="space-y-0.5 text-[13px]">
          <p className="font-medium text-ink">{data.me.name}</p>
          <p className="text-muted">{roleLabel}</p>
        </div>
      </aside>

      {data.me.role === "medico" && data.me.providerId && (
        <ProviderScheduleCard providerId={data.me.providerId} canEdit onDone={onDone} />
      )}

      {data.me.role === "medico" && data.providerSettings && (
        <ChangePolicyCard settings={data.providerSettings} onDone={onDone} />
      )}

      <DurationStatsCard />

      {data.changeRequests.length > 0 && <ChangeRequestsCard items={data.changeRequests} onDone={onDone} />}

    </>
  );
}

// ---------------------------------------------------------------------------
// Profesionales tab (admin / secretaría only)
// ---------------------------------------------------------------------------

function ProfesionalesPanel({
  data,
  onDone,
}: {
  data: Extract<SystemData, { role: "staff" }>;
  onDone: (msg: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="max-w-md">
        <AddProfessional onDone={onDone} />
      </div>

      <h3 className={SECTION_LABEL}>Profesionales ({data.providers.length})</h3>

      {data.providers.length === 0 ? (
        <p className="text-[13px] text-muted">
          Todavía no hay profesionales. Agregá el primero acá abajo o desde el chat.
        </p>
      ) : (
        <div className="flex flex-col">
          {data.providers.map((p) => (
            <ProviderRow key={p.id} provider={p} canEditSchedule={data.me.canAdmin} onDone={onDone} />
          ))}
        </div>
      )}

      <AdminsPanel me={data.me} onDone={onDone} />

      {data.providers.length === 0 && <OnboardingChecklist providers={data.providers.length} />}
    </div>
  );
}

type OrgMember = {
  userId: string;
  name: string;
  email: string;
  role: "medico" | "recepcion";
  specialty?: string;
  isAdmin: boolean;
};

/** ¿Los pacientes reservan turnos por su cuenta? Solo lo ve y cambia quien administra. */
function PatientBookingPanel({ onDone }: { onDone: (msg: string) => void }) {
  const [mode, setMode] = useState<"off" | "open" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/organizations/booking")
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d.ok && d.canAdmin) setMode(d.patientBooking);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle() {
    if (!mode) return;
    const next = mode === "open" ? "off" : "open";
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/organizations/booking", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ patientBooking: next }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo guardar.");
        return;
      }
      setMode(d.patientBooking);
      onDone(next === "open" ? "Los pacientes ya pueden reservar solos." : "Los turnos los agenda solo recepción.");
    } finally {
      setBusy(false);
    }
  }

  if (mode === null) return null;

  const on = mode === "open";
  return (
    <section className="space-y-3">
      <h3 className={SECTION_LABEL}>Reserva de turnos por pacientes</h3>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-neutral-800 bg-surface p-4 light:rounded-[14px] light:border-transparent">
        <div>
          <p className="text-[14.5px]">{on ? "Reserva online activada" : "Reserva online desactivada"}</p>
          <p className="mt-0.5 text-[13px] leading-normal text-neutral-400">
            {on
              ? "Los pacientes buscan y reservan horarios por su cuenta. Cada profesional puede restringirlo en su agenda."
              : "Solo recepción y los profesionales agendan. Los pacientes no ven horarios disponibles."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Reserva online"
          onClick={toggle}
          disabled={busy}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-fg" : "bg-neutral-800"}`}
        >
          <span
            className={`absolute top-0.5 h-4 w-4 rounded-full transition-all ${on ? "right-0.5 bg-bg" : "left-0.5 bg-neutral-500"}`}
          />
        </button>
      </div>
      {error && <p className="text-[12px] text-red-600">{error}</p>}
    </section>
  );
}

/** Número de WhatsApp propio del consultorio — remitente de los avisos a sus pacientes. */
function WhatsAppPanel({ onDone }: { onDone: (msg: string) => void }) {
  const [value, setValue] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [providerReady, setProviderReady] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/organizations/whatsapp")
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d.ok) return;
        setValue(d.whatsappFrom);
        setSaved(d.whatsappFrom);
        setProviderReady(d.providerReady);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/organizations/whatsapp", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ whatsappFrom: value }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo guardar.");
        return;
      }
      setValue(d.whatsappFrom);
      setSaved(d.whatsappFrom);
      onDone(d.message ?? "Listo.");
    } finally {
      setBusy(false);
    }
  }

  if (value === null) return null;

  return (
    <section className="space-y-3">
      <h3 className={SECTION_LABEL}>WhatsApp del consultorio</h3>
      <div className="flex flex-col gap-3 rounded-lg border border-neutral-800 bg-surface p-4 light:rounded-[14px] light:border-transparent">
        <p className="text-[13px] leading-normal text-neutral-400">
          Desde este número salen los avisos de turno a tus pacientes. Vacío = se avisa por email.
          {!providerReady && " (Falta configurar Twilio en el servidor: por ahora no se envía.)"}
        </p>
        <div className="flex gap-2">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="+54 9 11 5555 1234"
            aria-label="Número de WhatsApp del consultorio"
            className={`${FIELD} min-w-0 flex-1`}
          />
          <button className={`${BTN} h-9`} disabled={busy || value === saved} onClick={save}>
            Guardar
          </button>
        </div>
      </div>
      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </section>
  );
}

/** Quién administra el consultorio — designar / quitar admins entre el equipo. */
function AdminsPanel({
  me,
  onDone,
}: {
  me: { userId: string; canAdmin: boolean };
  onDone: (msg: string) => void;
}) {
  const [members, setMembers] = useState<OrgMember[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/organizations/members")
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d.ok) setMembers(d.members);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle(member: OrgMember) {
    const next = !member.isAdmin;
    if (!next && member.userId === me.userId && !window.confirm("¿Quitarte a vos mismo/a como administrador/a?")) {
      return;
    }
    setBusyId(member.userId);
    setError("");
    try {
      const r = await fetch("/api/organizations/members", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: member.userId, isAdmin: next }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo actualizar.");
        return;
      }
      setMembers((prev) => prev?.map((m) => (m.userId === member.userId ? { ...m, isAdmin: next } : m)) ?? prev);
      onDone(d.message ?? "Listo.");
    } finally {
      setBusyId(null);
    }
  }

  if (!members) return null;

  return (
    <div className="space-y-2">
      <h3 className={SECTION_LABEL}>Administradores</h3>
      <p className="text-[13px] text-neutral-400">
        Pueden dar de alta o baja al equipo y designar otros administradores.
      </p>
      <div className="flex flex-col">
        {members.map((m) => (
          <div key={m.userId} className="cl-row flex items-center gap-3.5 border-b border-neutral-800 py-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[12px] text-neutral-400">
              {initials(m.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14.5px] text-ink">
                {m.name}
                {m.userId === me.userId && <span className="ml-1.5 text-[12px] text-neutral-500">(vos)</span>}
              </p>
              <p className="text-[12.5px] text-neutral-500">{m.role === "medico" ? m.specialty ?? "Médico/a" : "Recepción"}</p>
            </div>
            {m.isAdmin && <Pill className="!border-accent !text-fg">Admin</Pill>}
            <button
              className={`${BTN} h-7 shrink-0 text-[12px]`}
              disabled={busyId === m.userId}
              onClick={() => toggle(m)}
            >
              {m.isAdmin ? "Quitar admin" : "Hacer admin"}
            </button>
          </div>
        ))}
      </div>
      {error && <p className="text-[11px] text-neutral-200">{error}</p>}
    </div>
  );
}

/** One team member row, with dar de baja / reactivar. */
function ProviderRow({
  provider,
  canEditSchedule,
  onDone,
}: {
  provider: { id: string; name: string; specialty: string; roomLabel: string; active: boolean };
  canEditSchedule: boolean;
  onDone: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showSchedule, setShowSchedule] = useState(false);

  async function toggle() {
    const next = !provider.active;
    if (!next && !window.confirm(`¿Dar de baja a ${provider.name}? Deja de recibir turnos nuevos; su historial no se toca.`)) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/professionals/${provider.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ active: next }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo actualizar.");
        return;
      }
      onDone(d.message ?? "Listo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`cl-row border-b border-neutral-800 py-3 ${provider.active ? "" : "opacity-70"}`}>
      <div className="flex items-center gap-3.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[12px] text-neutral-400">
          {initials(provider.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] text-ink">{provider.name}</p>
          <p className="truncate text-[12.5px] text-neutral-500">
            {provider.specialty} · {provider.roomLabel}
          </p>
        </div>
        <Pill className={provider.active ? "!border-accent !text-fg" : ""}>{provider.active ? "Activo" : "De baja"}</Pill>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            className={`${BTN} h-7 text-[12px]`}
            onClick={() => setShowSchedule((v) => !v)}
          >
            {showSchedule ? "Ocultar horario" : "Horario"}
          </button>
          <button
            className={`${BTN} h-7 text-[12px]`}
            disabled={busy}
            onClick={toggle}
          >
            {provider.active ? "Dar de baja" : "Reactivar"}
          </button>
        </div>
      </div>
      {error && <p className="mt-1 text-[11px] text-neutral-200">{error}</p>}
      {showSchedule && (
        <div className="mt-2">
          <ProviderScheduleCard providerId={provider.id} canEdit={canEditSchedule} onDone={onDone} />
        </div>
      )}
    </div>
  );
}

const OTHER = "__other__";

/** Secretaría / founder: add a team member (secretaría or professional) to the active org. */
function AddProfessional({ onDone }: { onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<"medico" | "recepcion">("medico");
  const [f, setF] = useState({ dni: "", name: "", email: "", phone: "", specialty: "", specialtyOther: "", roomLabel: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });

  const specialty = f.specialty === OTHER ? f.specialtyOther.trim() : f.specialty;
  // DNI alone is enough for someone already in the system; the server asks for
  // the rest only when the person is new.
  const ready = f.dni.replace(/\D/g, "").length >= 7;

  function reset() {
    setF({ dni: "", name: "", email: "", phone: "", specialty: "", specialtyOther: "", roomLabel: "" });
    setRole("medico");
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/professionals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          role,
          dni: f.dni.trim(),
          name: f.name.trim() || undefined,
          email: f.email.trim() || undefined,
          phone: f.phone.trim() || undefined,
          specialty: role === "medico" ? specialty || undefined : undefined,
          roomLabel: role === "medico" ? f.roomLabel.trim() || undefined : undefined,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo dar de alta.");
        return;
      }
      reset();
      setOpen(false);
      onDone(d.message ?? "Alta realizada.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button className={`${BTN_DARK} h-9 px-4 text-[13px]`} onClick={() => setOpen(true)}>
        + Agregar al equipo
      </button>
    );
  }

  return (
    <div className="grid max-w-2xl gap-4 rounded-lg border border-neutral-800 bg-surface p-5 sm:grid-cols-2 light:rounded-[14px] light:border-transparent">
      <div className="flex items-center justify-between sm:col-span-2">
        <h3 className="font-display text-[20px] font-medium leading-tight tracking-[-.01em]">Nueva persona</h3>
        <button className={`${BTN} h-7 text-[12px]`} onClick={() => setOpen(false)}>
          Cerrar
        </button>
      </div>

      <div className="flex w-fit rounded-md border border-neutral-800 p-0.5 text-[12.5px] sm:col-span-2">
        {(
          [
            ["medico", "Profesional"],
            ["recepcion", "Secretaría"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            onClick={() => setRole(v)}
            className={`rounded-[6px] px-3 py-1.5 transition-colors ${
              role === v ? "bg-accent-800 text-fg" : "text-neutral-400 hover:text-fg"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <label className="block space-y-1.5"><span className="text-[12px] text-neutral-500">DNI</span><input value={f.dni} onChange={set("dni")} className={FIELD} /></label>
      <p className="text-[12px] text-neutral-500 sm:col-span-2">
        Si ya está en el sistema, con el DNI alcanza. Si es nuevo/a, completá también:
      </p>
      <label className="block space-y-1.5">
        <span className="text-[12px] text-neutral-500">{role === "medico" ? "Nombre con título (Dra. Laura Gómez)" : "Nombre y apellido"}</span>
        <input value={f.name} onChange={set("name")} className={FIELD} />
      </label>
      <label className="block space-y-1.5"><span className="text-[12px] text-neutral-500">Email para ingresar / recuperar PIN</span><input type="email" value={f.email} onChange={set("email")} className={FIELD} /></label>
      <label className="block space-y-1.5"><span className="text-[12px] text-neutral-500">Teléfono</span><input value={f.phone} onChange={set("phone")} className={FIELD} /></label>

      {role === "medico" && (
        <>
          <label className="block space-y-1.5">
          <span className="text-[12px] text-neutral-500">Tipo de profesional</span>
          <select value={f.specialty} onChange={set("specialty")} className={FIELD}>
            <option value="">Tipo de profesional…</option>
            {SPECIALTIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
            <option value={OTHER}>Otra…</option>
          </select>
          </label>
          {f.specialty === OTHER && (
            <input
              value={f.specialtyOther}
              onChange={set("specialtyOther")}
              placeholder="Especificá la especialidad / profesión"
              className={FIELD}
            />
          )}
          <label className="block space-y-1.5"><span className="text-[12px] text-neutral-500">Consultorio / box (opcional)</span><input value={f.roomLabel} onChange={set("roomLabel")} className={FIELD} /></label>
        </>
      )}

      <p className="text-[12px] text-neutral-500 sm:col-span-2">
        La persona entra con su DNI o email y “Olvidé mi PIN” para elegir su PIN.
      </p>
      <div className="sm:col-span-2">
        <button className={`${BTN_DARK} h-10 px-4 text-[13px]`} disabled={busy || !ready} onClick={submit}>
          Dar de alta
        </button>
      </div>
      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </div>
  );
}

/** Shown right after a consultorio is created, while there are no professionals yet. */
const ONBOARDING_HIDDEN_KEY = "clavdia_onboarding_hidden";

/** Guía de primeros pasos: avanza sola con lo que ya está cargado y se puede ocultar. */
function OnboardingChecklist({ providers }: { providers: number }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        setHidden(localStorage.getItem(ONBOARDING_HIDDEN_KEY) === "1");
      } catch {
        /* ignore */
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);
  if (hidden) return null;
  const items: { label: string; done: boolean }[] = [
    { label: "Crear el consultorio", done: true },
    { label: "Agregá tus profesionales (o pedíselo al chat)", done: providers > 0 },
    { label: "Revisá dirección y horarios en Mi consultorio", done: false },
    { label: "Cargá pacientes desde Pacientes o el chat", done: false },
    { label: "Cada profesional carga sus precios y su política de cambios de turno", done: false },
  ];
  const doneCount = items.filter((i) => i.done).length;
  return (
    <aside className={`${CARD} gap-2 p-6`}>
      <div className="flex items-baseline justify-between">
        <h3 className="font-display text-[20px] font-medium leading-tight tracking-[-.01em]">Primeros pasos</h3>
        <span className="text-[13px] tabular-nums text-neutral-400">
          {doneCount} de {items.length}
        </span>
      </div>
      <div className="my-2 h-1 overflow-hidden rounded-full bg-hairline" role="img" aria-label={`${doneCount} de ${items.length} pasos`}>
        <div className="h-full origin-left bg-fg transition-transform duration-700" style={{ width: `${(doneCount / items.length) * 100}%` }} />
      </div>
      <ul className="flex flex-col">
        {items.map((it) => (
          <li key={it.label} className="flex items-center gap-3.5 border-b border-neutral-800 py-3 text-[14.5px] last:border-b-0">
            <span
              aria-hidden
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${it.done ? "border-fg bg-fg text-bg" : "border-neutral-600"}`}
            >
              {it.done && (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="cl-check">
                  <path pathLength={1} d="M5 12l4 4 10-10" />
                </svg>
              )}
            </span>
            <span className={it.done ? "text-neutral-500 line-through" : ""}>{it.label}</span>
          </li>
        ))}
      </ul>
      <button
        className="self-start text-[12.5px] text-neutral-400 hover:text-fg"
        onClick={() => {
          try {
            localStorage.setItem(ONBOARDING_HIDDEN_KEY, "1");
          } catch {
            /* ignore */
          }
          setHidden(true);
        }}
      >
        Ocultar esta guía
      </button>
    </aside>
  );
}

function ChangePolicyCard({
  settings,
  onDone,
}: {
  settings: ProviderSettings;
  onDone: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  async function patch(body: Partial<ProviderSettings>) {
    setBusy(true);
    try {
      const r = await fetch("/api/providers/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (r.ok) onDone("Política de cambios actualizada.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className={CARD}>
      <h3 className="text-[14px] font-medium tracking-tight text-ink">Cambios de turno (mi agenda)</h3>

      <Toggle
        label="¿Quién puede sacar o cambiar turnos?"
        value={settings.whoCanChange}
        disabled={busy}
        options={[
          { value: "anyone", label: "Cualquiera (incluye paciente)" },
          { value: "staff_only", label: "Solo recepción y yo" },
        ]}
        onChange={(v) => patch({ whoCanChange: v as ProviderSettings["whoCanChange"] })}
      />

      <Toggle
        label="Cambios del paciente con menos de 24 h"
        value={settings.lateChangePolicy}
        disabled={busy}
        options={[
          { value: "direct", label: "Directos" },
          { value: "needs_approval", label: "Requieren mi aprobación" },
        ]}
        onChange={(v) => patch({ lateChangePolicy: v as ProviderSettings["lateChangePolicy"] })}
      />
    </aside>
  );
}

function Toggle({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-[12px] font-medium text-ink">{label}</p>
      <div className="flex flex-col gap-1">
        {options.map((o) => (
          <button
            key={o.value}
            disabled={disabled || o.value === value}
            onClick={() => onChange(o.value)}
            className={`rounded-md border px-2.5 py-1.5 text-left text-[12px] transition-colors ${
              o.value === value
                ? "border-accent bg-accent-900 text-accent-200"
                : "border-hairline text-ink hover:border-ink disabled:opacity-40"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ChangeRequestsCard({ items, onDone }: { items: ChangeReq[]; onDone: (msg: string) => void }) {
  return (
    <aside className={CARD}>
      <h3 className="text-[14px] font-medium tracking-tight text-ink">
        Pedidos de cambio <span className="text-[11px] text-muted">({items.length})</span>
      </h3>
      {items.map((it) => (
        <ChangeRequestRow key={it.id} it={it} onDone={onDone} />
      ))}
    </aside>
  );
}

function ChangeRequestRow({ it, onDone }: { it: ChangeReq; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(approved: boolean) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/appointment-changes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: it.id, approved }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo procesar.");
        return;
      }
      onDone(
        approved
          ? `Cambio aplicado (${it.kind === "cancel" ? "cancelación" : "reprogramación"}).`
          : "Pedido rechazado.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-hairline p-3">
      <p className="text-[13px] font-medium text-ink">
        {it.kind === "cancel" ? "Cancelar" : "Reprogramar"} · {it.patientName}
      </p>
      <p className="text-[12px] text-muted">
        {it.providerName} · {fmtDateTime(it.currentStart)}
        {it.reason ? ` · ${it.reason}` : ""}
      </p>
      <p className="text-[11px] text-neutral-500">Pedido por {it.requestedBy}</p>
      {it.appointmentStatus && it.appointmentStatus !== "scheduled" && (
        <p className="text-[11px] text-neutral-300">El turno ya está {it.appointmentStatus}.</p>
      )}
      <div className="flex gap-2">
        <button className={BTN_DARK} disabled={busy} onClick={() => decide(true)}>
          Aprobar
        </button>
        <button className={BTN} disabled={busy} onClick={() => decide(false)}>
          Rechazar
        </button>
      </div>
      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Patient panels
// ---------------------------------------------------------------------------

function PatientChangeRequests({ items }: { items: ChangeReq[] }) {
  return (
    <aside className={CARD}>
      <h3 className="text-[14px] font-medium tracking-tight text-ink">Mis pedidos de cambio</h3>
      {items.map((it) => (
        <div key={it.id} className="rounded-lg border border-hairline px-3 py-2">
          <p className="text-[12px] font-medium text-ink">
            {it.kind === "cancel" ? "Cancelación" : "Reprogramación"} · {fmtDateTime(it.currentStart)}
          </p>
          <p className="text-[11px] text-neutral-300">En revisión del profesional.</p>
        </div>
      ))}
    </aside>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <p className="text-muted">
      <span className="text-neutral-500">{label}: </span>
      {value}
    </p>
  );
}

function PatientProfile({ p }: { p: Extract<SystemData, { role: "paciente" }>["profile"] }) {
  const dob = new Date(`${p.dateOfBirth}T12:00:00`).toLocaleDateString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

  return (
    <aside className={CARD}>
      <h3 className="text-[14px] font-medium tracking-tight text-ink">Mi ficha</h3>
      <div className="space-y-0.5 text-[13px]">
        <p className="text-[15px] font-medium text-ink">{p.fullName}</p>
        <p className="text-muted">
          DNI {p.dni} · nació el {dob}
        </p>
        <p className="text-muted">{p.coverage}</p>
        {p.phone && <p className="text-muted">{p.phone}</p>}
        {p.email && <p className="text-muted">{p.email}</p>}
      </div>

      <Chips title="Alergias" items={p.allergies} empty="Sin alergias registradas." />
      <Chips title="Condiciones activas" items={p.activeConditions} empty="Sin condiciones registradas." />

      <div className="space-y-1.5">
        <p className="text-[12px] font-medium uppercase tracking-wide text-muted">Medicación</p>
        {p.medications.length === 0 && <p className="text-[12px] text-muted">Sin medicación registrada.</p>}
        {p.medications.map((m, i) => (
          <div key={i} className="flex items-center justify-between rounded-lg border border-hairline px-3 py-1.5">
            <span className="text-[12px] text-ink">
              {m.name} <span className="text-muted">{m.dose}</span>
            </span>
            {m.chronic && (
              <span className="rounded-full bg-neutral-900 px-2 py-0.5 text-[10px] font-medium text-muted">crónica</span>
            )}
          </div>
        ))}
      </div>

      <Chips title="Consultorios" items={p.orgs} empty="—" />
    </aside>
  );
}

function Chips({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[12px] font-medium uppercase tracking-wide text-muted">{title}</p>
      {items.length === 0 ? (
        <p className="text-[12px] text-muted">{empty}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {items.map((it, i) => (
            <span key={i} className="rounded-full border border-hairline px-2.5 py-1 text-[12px] text-ink">
              {it}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
