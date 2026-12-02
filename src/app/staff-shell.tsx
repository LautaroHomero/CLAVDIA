"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowCounterClockwiseIcon, CaretDownIcon } from "@phosphor-icons/react";
import type { Actor, Role } from "@/lib/domain/types";
import { SystemView } from "./system-view";
import { ConsultaView } from "./consulta/consulta-view";
import { CajaView } from "./caja-view";
import { StockView } from "./stock-view";
import { HoyView } from "./hoy-view";
import { Composer } from "./assistant/composer";
import { buildTrace, chatRequests, ErrorLine, latestBriefing, MessageView, showThinking } from "./assistant/messages";
import { type ApprovalsData, PatientContext, RequestsList, TraceView, usePoll } from "./assistant/panels";
import type { ThreadProps } from "./assistant/thread";
import { SCENARIOS } from "./assistant/scenarios";
import { BTN_GHOST, firstName, greeting, initials, Thinking, ThemeToggle, useTheme, Wordmark } from "./ui";

// Staff (médico/a y recepción): barra superior con tres secciones (Hoy · Agenda · Pacientes),
// lo que se configura una vez vive en el menú del avatar, y una sola barra para hablarle a
// Klavdia, fija abajo en todas las secciones.

type Section = "hoy" | "chat" | "agenda" | "pacientes" | "equipo" | "consultorio" | "caja" | "stock" | "consulta";
const SECTIONS: Section[] = ["hoy", "chat", "agenda", "pacientes", "equipo", "consultorio", "caja", "stock", "consulta"];
const SECTION_KEY = "clavdia_section";

const ROLE_LABEL: Record<Role, string> = {
  medico: "Médico/a",
  recepcion: "Recepción",
  paciente: "Paciente",
};

const TABS: { id: Section; label: string }[] = [
  { id: "hoy", label: "Hoy" },
  { id: "chat", label: "Chat" },
  { id: "agenda", label: "Agenda" },
  { id: "pacientes", label: "Pacientes" },
  { id: "stock", label: "Stock" },
];
/** Por ahora Stock es solo para administradores del consultorio. */
const ADMIN_ONLY: Section[] = ["stock"];

export function StaffShell({
  actor,
  thread,
  aiEnabled,
  onLogout,
}: {
  actor: Actor;
  thread: ThreadProps;
  aiEnabled: boolean;
  onLogout: () => void;
}) {
  const isMedico = actor.role === "medico";
  const isAdmin = Boolean(actor.activeOrg?.canAdmin);
  const visibleTabs = TABS.filter((t) => (isAdmin || !ADMIN_ONLY.includes(t.id)) && (aiEnabled || t.id !== "chat"));
  const [section, setSection] = useState<Section>("hoy");
  const [consultaAppt, setConsultaAppt] = useState<string | null>(null);
  const [approvals, refreshApprovals] = usePoll<ApprovalsData>("/api/approvals", 3000);
  const pendingCount = approvals?.pending.length ?? 0;
  const slackEnabled = approvals?.slackEnabled ?? false;

  useEffect(() => {
    const restore = () => {
      try {
        const v = localStorage.getItem(SECTION_KEY) as Section | null;
        if (v && v !== "consulta" && (aiEnabled || v !== "chat") && SECTIONS.includes(v) && (isAdmin || !ADMIN_ONLY.includes(v))) setSection(v);
      } catch {
        /* ignore */
      }
    };
    restore();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al montar: restaura la sección guardada
  }, []);

  function go(s: Section) {
    setSection(s);
    try {
      if (s !== "consulta") localStorage.setItem(SECTION_KEY, s);
    } catch {
      /* ignore */
    }
  }

  const activeTab: Section = section;

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-bg">
      <header className="flex h-14 shrink-0 items-center gap-5 cl-hl bg-header text-fg px-4 sm:gap-8 sm:px-6">
        <button onClick={() => go("hoy")} aria-label="Klavdia — ir a Hoy" className="shrink-0">
          <Wordmark size={17} />
        </button>
        <nav className="hidden h-full items-stretch gap-1 sm:gap-2 md:flex" aria-label="Secciones">
          {[...visibleTabs, ...(isMedico ? [{ id: "consulta" as Section, label: "Consulta" }] : [])].map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => go(t.id)}
                aria-current={active ? "page" : undefined}
                className={`group relative flex items-center px-2.5 text-[14px] transition-colors sm:px-3 ${
                  active ? "text-fg" : "text-neutral-400 hover:text-fg"
                }`}
              >
                {t.label}
                {t.id === "hoy" && pendingCount > 0 && (
                  <span className="ml-1.5 inline-block h-1.5 w-1.5 animate-cl-ring rounded-full bg-accent" />
                )}
                <span
                  aria-hidden
                  className={`absolute inset-x-2.5 bottom-0 h-[2px] origin-left bg-fg transition-transform duration-300 ease-out sm:inset-x-3 ${
                    active ? "" : "scale-x-0 opacity-40 group-hover:scale-x-100"
                  }`}
                />
              </button>
            );
          })}
        </nav>
        <span className="flex-1" />
        <span className="hidden truncate text-[13px] text-neutral-400 md:block">{actor.activeOrg?.name}</span>
        <span className="hidden md:block">
          <ThemeToggle />
        </span>
        <AvatarMenu actor={actor} go={go} onLogout={onLogout} />
      </header>

      <main className="flex min-h-0 min-w-0 flex-1">
        {/* Hoy, Chat y Consulta ya traen su propio h1; el resto lo declara acá para lectores de pantalla. */}
        {section !== "hoy" && section !== "chat" && section !== "consulta" && (
          <h1 className="sr-only">
            {TABS.find((t) => t.id === section)?.label ?? section.charAt(0).toUpperCase() + section.slice(1)}
          </h1>
        )}
        {section === "hoy" && (
          <HoyView
            actor={actor}
            approvals={approvals}
            refreshApprovals={refreshApprovals}
            onOpenConsulta={(id) => {
              setConsultaAppt(id);
              go("consulta");
            }}
          />
        )}
        {aiEnabled && section === "chat" && <ChatView actor={actor} thread={thread} slackEnabled={slackEnabled} />}
        {section === "consulta" && isMedico && (
          <ConsultaView actor={actor} appointmentId={consultaAppt} onAppointmentChange={setConsultaAppt} />
        )}
        {(section === "agenda" || section === "pacientes" || section === "equipo" || section === "consultorio") && (
          <SystemView actor={actor} section={section} />
        )}
        {section === "caja" && <CajaView actor={actor} />}
        {section === "stock" && isAdmin && <StockView actor={actor} />}
      </main>

      {aiEnabled && section === "hoy" && (
        <div className="shrink-0 border-t border-neutral-800 bg-header px-4 pb-4 pt-3 sm:px-6">
          <div className="mx-auto flex max-w-[720px] flex-col items-center gap-2.5">
            <div className="flex flex-wrap justify-center gap-2">
              {SCENARIOS[actor.role as "medico" | "recepcion"].slice(0, 3).map((sc) => (
                <button
                  key={sc.label}
                  onClick={() => {
                    go("chat");
                    thread.send(sc.text);
                  }}
                  title={sc.text}
                  className="h-7 rounded-pill border border-neutral-800 px-3 text-[12.5px] text-neutral-400 transition-colors hover:border-fg hover:bg-fg hover:text-bg"
                >
                  {sc.label}
                </button>
              ))}
            </div>
            <div className="w-full">
              <Composer
                value={thread.input}
                onChange={thread.setInput}
                onSubmit={() => {
                  go("chat");
                  thread.send(thread.input);
                }}
                disabled={thread.status === "submitted" || thread.status === "streaming"}
                placeholder="Hablale a Klavdia…"
                variant="barra"
              />
            </div>
          </div>
        </div>
      )}

      {/* Celular: navegación inferior (el pulgar llega; la barra de arriba solo queda en pantallas anchas). */}
      <nav
        className="flex shrink-0 border-t border-neutral-800 bg-header text-fg md:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        aria-label="Secciones"
      >
        {[
          TABS[0],
          TABS[2],
          TABS[3],
          ...(isMedico ? [{ id: "consulta" as Section, label: "Consulta" }] : isAdmin ? [TABS[4]] : []),
          ...(aiEnabled ? [TABS[1]] : []),
        ].map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => go(t.id)}
              aria-current={active ? "page" : undefined}
              className={`relative flex min-h-14 flex-1 items-center justify-center px-1 text-[13px] transition-colors ${
                active ? "font-semibold text-fg" : "text-neutral-400"
              }`}
            >
              {t.label}
              {t.id === "hoy" && pendingCount > 0 && (
                <span className="absolute right-[22%] top-3 h-1.5 w-1.5 animate-cl-ring rounded-full bg-accent" />
              )}
              {active && <span className="absolute inset-x-4 top-0 h-[2px] rounded-full bg-fg" />}
            </button>
          );
        })}
      </nav>

    </div>
  );
}

// ---------------------------------------------------------------------------
// Menú del avatar: todo lo que se configura una vez
// ---------------------------------------------------------------------------

function AvatarMenu({ actor, go, onLogout }: { actor: Actor; go: (s: Section) => void; onLogout: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const entries: { label: string; section: Section; show: boolean }[] = [
    { label: "Equipo", section: "equipo", show: Boolean(actor.activeOrg?.canAdmin) },
    { label: "Mi consultorio", section: "consultorio", show: true },
    { label: "Caja", section: "caja", show: true },
  ];

  const item =
    "flex h-10 w-full items-center justify-between rounded-md px-3 text-left text-[14px] text-neutral-200 transition-colors hover:bg-accent-900";

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        title={actor.name}
        aria-label={`Menú de ${actor.name}`}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex h-8 w-8 items-center justify-center rounded-full border border-neutral-800 text-[12px] text-fg transition-colors hover:border-accent-700 hover:bg-accent-900"
      >
        {initials(actor.name)}
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-11 z-40 flex w-72 animate-cl-in flex-col gap-1 rounded-xl bg-surface p-2 shadow-lg"
        >
          <div className="flex flex-col gap-0.5 px-3 pb-2 pt-2">
            <span className="text-[14px] font-medium">{actor.name}</span>
            <span className="text-[12px] text-neutral-400">
              {actor.activeOrg?.specialty ?? ROLE_LABEL[actor.role]} · {actor.activeOrg?.name}
            </span>
          </div>
          {actor.orgs.length > 1 && (
            <label className="flex flex-col gap-1 px-3 pb-2 text-[11px] uppercase tracking-[.08em] text-neutral-500">
              Consultorio
              <select
                value={actor.activeOrg?.id ?? ""}
                onChange={async (e) => {
                  await fetch("/api/auth/switch-org", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ organizationId: e.target.value }),
                  });
                  setOpen(false);
                  router.refresh();
                }}
                className="h-8 rounded-md border border-neutral-800 bg-transparent px-2 text-[13px] normal-case tracking-normal text-fg"
              >
                {actor.orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="border-t border-neutral-800 pt-1">
            {entries
              .filter((e) => e.show)
              .map((e) => (
                <button
                  key={e.section}
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    go(e.section);
                  }}
                  className={item}
                >
                  {e.label}
                </button>
              ))}
            <button role="menuitem" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className={item}>
              Tema
              <span className="text-[13px] text-neutral-400">{theme === "dark" ? "Oscuro" : "Claro"}</span>
            </button>
            <button role="menuitem" onClick={onLogout} className={item}>
              Salir
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat con Klavdia — una vista más, como Agenda o Pacientes
// ---------------------------------------------------------------------------

function ChatView({
  actor,
  thread,
  slackEnabled,
}: {
  actor: Actor;
  thread: ThreadProps;
  slackEnabled: boolean;
}) {
  const { messages, status, error } = thread;
  const busy = status === "submitted" || status === "streaming";
  const [tab, setTab] = useState<"contexto" | "recorrido">("contexto");
  const scrollRef = useRef<HTMLDivElement>(null);
  const role = actor.role as "medico" | "recepcion";

  const briefing = useMemo(() => latestBriefing(messages), [messages]);
  const requests = useMemo(() => chatRequests(messages), [messages]);
  const trace = useMemo(() => buildTrace(messages, status), [messages, status]);
  const thinking = showThinking(messages, status);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section className="flex min-h-0 min-w-0 flex-col">
        <header className="cl-hl flex h-12 shrink-0 items-center gap-3 px-5 sm:px-7">
          <h2 className="sr-only">Chat</h2>
          <span className="flex-1" />
          {slackEnabled && <span className="hidden text-[12px] text-neutral-400 sm:block">Slack conectado</span>}
          <button onClick={thread.reset} className={`${BTN_GHOST} h-[30px]`}>
            <ArrowCounterClockwiseIcon size={14} />
            Reiniciar
          </button>
        </header>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-3 pt-6 sm:px-7">
          <div className="mx-auto flex max-w-[720px] flex-col gap-3.5">
            {messages.length === 0 && (
              <div className="flex flex-col gap-4 pt-[8vh]">
                <h1 className="font-display text-[24px] font-medium leading-tight tracking-[-.01em]" suppressHydrationWarning>
                  {greeting()}, {firstName(actor.name)}.{" "}
                  {role === "recepcion" ? "¿Qué entró por teléfono o mostrador?" : "¿En qué te ayudo?"}
                </h1>
                <p className="text-[14px] text-neutral-400">
                  {role === "recepcion"
                    ? "Escribilo como te lo dijeron: identifico al paciente, agendo, abro agendas de profesionales y pido aprobación cuando hace falta."
                    : "Preguntá por tu agenda, una ficha o tus pendientes, o pedime que abra o cambie tu horario de trabajo."}
                </p>
                <div className="flex flex-wrap gap-2">
                  {SCENARIOS[role].map((sc) => (
                    <button
                      key={sc.label}
                      onClick={() => thread.send(sc.text)}
                      title={sc.text}
                      className="h-9 rounded-pill border border-neutral-800 px-4 text-[13px] text-neutral-300 transition-colors hover:border-accent-700 hover:bg-accent-900"
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <MessageView key={m.id} msg={m} streaming={busy && i === messages.length - 1} canAct variant="cabina" />
            ))}
            {thinking && (
              <div className="pl-8">
                <Thinking />
              </div>
            )}
            {error && <ErrorLine message={`No pude responder: ${error.message}`} />}
          </div>
        </div>

        <div className="shrink-0 px-5 pb-5 pt-2 sm:px-7">
          <div className="mx-auto max-w-[720px]">
            <Composer
              value={thread.input}
              onChange={thread.setInput}
              onSubmit={() => thread.send(thread.input)}
              disabled={busy}
              placeholder={
                role === "recepcion"
                  ? "Contale a Klavdia qué pasó… «Abrile la agenda a la Dra. Pérez, lunes a viernes de 9 a 13»"
                  : "Preguntale a Klavdia… «¿Qué turnos tengo mañana?»"
              }
              variant="barra"
            />
          </div>
        </div>
      </section>

      <aside className="hidden min-h-0 flex-col border-l border-neutral-800 lg:flex">
        <div className="flex shrink-0 gap-1 border-b border-neutral-800 px-[18px] py-2.5 text-[12.5px]">
          {(["contexto", "recorrido"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-[6px] px-3 py-[5px] capitalize transition-colors ${
                tab === t ? "bg-accent-900 text-accent-200" : "text-neutral-400 hover:text-fg"
              }`}
            >
              {t}
              {t === "recorrido" && trace.some((n) => n.st === "wait") && (
                <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-accent align-middle" />
              )}
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-[22px] overflow-y-auto px-[18px] py-5">
          {tab === "contexto" ? (
            <>
              <PatientContext briefing={briefing} />
              <RequestsList
                items={requests}
                title={role === "recepcion" ? "Pedidos al profesional" : "Pedidos en esta conversación"}
              />
            </>
          ) : (
            <TraceView nodes={trace} status={status} />
          )}
        </div>
      </aside>
    </div>
  );
}
