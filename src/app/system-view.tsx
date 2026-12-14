"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Actor, ProviderSettings } from "@/lib/domain/types";
import { MonthCalendar } from "./system-calendar";
import { PatientsPanel } from "./system-patients";
import { ProviderScheduleCard } from "./schedule-editor";
import { ChangeRequestsCard, type ChangeReq } from "./change-requests";
import { PerfilView } from "./perfil-view";
import { ConsultorioView } from "./consultorio-view";
import { EquipoView } from "./equipo-view";
import { ImportPatientsPanel } from "./import-patients-panel";
import { Page } from "./page-ui";
import { BTN_PRIMARY } from "./ui";
import { UploadSimpleIcon } from "@phosphor-icons/react";
import {
  BTN,
  BTN_DARK,
  CalRow,
  localToday,
  CARD,
  DurationStatsCard,
  type CalRowItem,
  FIELD,
  fmtDateTime,
  PatientPicker,
  type PatientHit,
  SlotPicker,
} from "./system-shared";

type StaffView = "calendario" | "lista" | "pacientes";
const STAFF_VIEW_KEY = "clavdia_sistema_view";

interface CalItem extends CalRowItem {
  startIso: string;
}
type CalData = { title: string; days: { date: string; label: string; items: CalItem[] }[] };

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

export type SystemSection = "agenda" | "pacientes" | "equipo" | "consultorio" | "importar" | "perfil";

export function SystemView({
  actor,
  section = "agenda",
  onReserve,
  patientId,
  onNewConsulta,
  onOpenPrecios,
  onImport,
  onGoPatients,
  onLogout,
}: {
  actor: Actor;
  section?: SystemSection;
  onNewConsulta?: (patientId: string) => void;
  /** Staff: ficha que Pacientes abre de entrada. */
  patientId?: string | null;
  /** Paciente: abre el flujo de reserva (pestaña Turnos) en lugar del formulario de turno. */
  onReserve?: () => void;
  onOpenPrecios?: () => void;
  /** Administración: abre «Importar datos». */
  onImport?: () => void;
  /** Vuelve a Pacientes (desde Importar datos). */
  onGoPatients?: () => void;
  onLogout?: () => void;
}) {
  const [data, setData] = useState<SystemData | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [agendaMode, setAgendaMode] = useState<"calendario" | "lista">("calendario");
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadRef = useRef<() => void>(() => {});

  useEffect(() => {
    const restore = () => {
      try {
        const v = localStorage.getItem(STAFF_VIEW_KEY);
        // En el celular la agenda siempre arranca en el calendario; se puede pasar a la lista con el selector.
        if (window.innerWidth >= 768 && (v === "calendario" || v === "lista")) setAgendaMode(v);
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
  const staffView: StaffView = section === "pacientes" ? "pacientes" : agendaMode;

  // Paciente: su calendario + ficha, dentro de la columna móvil.
  if (!isStaff) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto md:flex-row">
        <section className="flex shrink-0 flex-col md:min-h-0 md:flex-1 md:shrink md:overflow-hidden">
          <header className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3 pt-2">
            <div className="min-w-0">
              <h2 className="font-display text-[24px] font-medium leading-tight tracking-[-.01em]">{onReserve ? "Turnos" : (data?.calendar.title ?? "Mis turnos")}</h2>
              {onReserve && <p className="mt-1 text-[13.5px] text-neutral-400">Tus turnos y un lugar para pedir uno nuevo.</p>}
            </div>
            {onReserve ? (
              <button className={`${BTN_PRIMARY} h-11 w-full md:w-auto`} onClick={onReserve}>
                Reservar un turno nuevo <span aria-hidden>→</span>
              </button>
            ) : (
              data && <NewAppointmentButton data={data} onDone={done} />
            )}
          </header>
          {flash && <p className="border-b border-neutral-800 bg-bg px-5 py-2 text-[12px] text-neutral-300">{flash}</p>}
          <div className="px-1 py-2 md:flex-1 md:overflow-y-auto">
            {!data ? (
              <p className="text-[13px] text-muted">Cargando…</p>
            ) : (
              <PatientTurnosList data={data.calendar} onDone={done} />
            )}
          </div>
        </section>
        {data?.role === "paciente" && data.changeRequests.length > 0 && (
          <div className="flex w-full flex-col gap-4 md:w-80">
            <PatientChangeRequests items={data.changeRequests} />
          </div>
        )}
      </div>
    );
  }

  // Mi perfil, Consultorio y Equipo son pantallas propias, con los datos de acá.
  if (section === "perfil" || section === "consultorio" || section === "equipo" || section === "importar") {
    if (data?.role !== "staff") return <p className="p-10 text-[13px] text-muted">Cargando…</p>;
    if (section === "perfil") {
      return (
        <PerfilView
          actor={actor}
          providerSettings={data.providerSettings}
          changeRequests={data.changeRequests}
          flash={flash}
          onDone={done}
          onLogout={onLogout ?? (() => {})}
        />
      );
    }
    if (section === "consultorio") {
      return (
        <ConsultorioView
          actor={actor}
          providers={data.providers}
          changeRequests={data.changeRequests}
          flash={flash}
          onDone={done}
          onOpenPrecios={onOpenPrecios ?? (() => {})}
        />
      );
    }
    if (section === "importar") {
      return data.me.canAdmin ? (
        <Page title="Importar datos" subtitle="Traé a Klavdia los pacientes que tenías en tu sistema anterior. No se borra ni se pisa nada de lo que ya cargaste." flash={flash}>
          <ImportPatientsPanel onDone={done} onGoPatients={onGoPatients} />
        </Page>
      ) : null;
    }
    return data.me.canAdmin ? <EquipoView me={data.me} providers={data.providers} flash={flash} onDone={done} /> : null;
  }

  return (
    <div
      className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] ${sidePanel ? "lg:grid-cols-[minmax(0,1fr)_360px]" : ""}`}
    >
      <main className="flex min-h-0 min-w-0 flex-col">
        <header className="flex shrink-0 flex-wrap items-end gap-3.5 px-4 pb-2 pt-6 sm:px-10 sm:pt-7">
          <div className="flex min-w-0 flex-col">
            <h2 className="font-display text-[26px] font-medium leading-tight tracking-[-.01em]">
              {section === "pacientes" ? "Pacientes" : "Agenda"}
            </h2>
            {/* Pacientes muestra su propio subtítulo, con el total. */}
            {section !== "pacientes" && <span className="mt-1.5 truncate text-[14px] text-neutral-400">{actor.activeOrg?.name}</span>}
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
          {data?.role === "staff" && section === "pacientes" && data.me.canAdmin && onImport && (
            <button type="button" className={`${BTN} h-9 px-4 text-[13px]`} onClick={onImport}>
              <UploadSimpleIcon size={14} aria-hidden /> Importar
            </button>
          )}
        </header>

        {flash && (
          <p className="animate-cl-in border-b border-neutral-800 bg-surface px-7 py-2 text-[12.5px] text-neutral-300">
            {flash}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-10 sm:py-6">
          {!data ? (
            <p className="text-[13px] text-muted">Cargando…</p>
          ) : data.role === "staff" && staffView === "calendario" ? (
            <MonthCalendar role={data.me.role} onDone={done} />
          ) : data.role === "staff" && staffView === "pacientes" ? (
            <PatientsPanel
              onDone={done}
              canSeeNotes={data.me.role === "medico"}
              initialPatientId={patientId}
              onNewConsulta={data.me.role === "medico" ? onNewConsulta : undefined}
            />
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


/** Turnos del paciente: «Próximos» y «Anteriores», en tarjetas (diseño de la pestaña Turnos). */
function PatientTurnosList({ data, onDone }: { data: Extract<SystemData, { role: "paciente" }>["calendar"]; onDone: (msg: string) => void }) {
  const today = localToday();
  const closed = new Set(["completed", "cancelled", "no-show"]);
  const label = (date: string) => {
    if (date === today) return "Hoy";
    const d = new Date(`${date}T12:00:00`);
    const wd = d.toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "");
    const mo = d.toLocaleDateString("es-AR", { month: "short" }).replace(".", "");
    return `${wd.charAt(0).toUpperCase()}${wd.slice(1)} ${d.getDate()} ${mo}`;
  };
  const all = data.days.flatMap((d) => d.items.map((it) => ({ it, dayLabel: label(d.date), date: d.date })));
  const next = all.filter((x) => !closed.has(x.it.status));
  const prev = all.filter((x) => closed.has(x.it.status)).reverse();
  if (all.length === 0) return <p className="text-[13px] text-muted">No hay turnos agendados.</p>;
  const group = (title: string, items: typeof all) =>
    items.length > 0 && (
      <section className="flex flex-col gap-2.5">
        <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">{title}</p>
        {items.map((x) => (
          <CalRow key={x.it.appointmentId} it={x.it} showProvider onDone={onDone} card={{ dayLabel: x.dayLabel }} />
        ))}
      </section>
    );
  return (
    <div className="flex flex-col gap-4">
      {group("Próximos", next)}
      {group("Anteriores", prev)}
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
  return (
    <>
      <ChangeRequestsCard items={data.changeRequests} onDone={onDone} />
      {data.me.role === "medico" && data.me.providerId && (
        <ProviderScheduleCard providerId={data.me.providerId} canEdit onDone={onDone} />
      )}
      <DurationStatsCard />
    </>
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
