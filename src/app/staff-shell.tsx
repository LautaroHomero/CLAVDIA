"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import type { Actor } from "@/lib/domain/types";
import { SystemView } from "./system-view";
import { ConsultaView } from "./consulta/consulta-view";
import { CajaView } from "./caja-view";
import { StockView } from "./stock-view";
import { CatalogView } from "./catalog-view";
import { HoyView } from "./hoy-view";
import { BottomBar, MoreView, Sidebar, type Section } from "./staff-nav";
import { Composer } from "./assistant/composer";
import { buildTrace, chatRequests, ErrorLine, latestBriefing, MessageView, showThinking } from "./assistant/messages";
import { type ApprovalsData, PatientContext, RequestsList, TraceView, usePoll } from "./assistant/panels";
import type { ThreadProps } from "./assistant/thread";
import { SCENARIOS } from "./assistant/scenarios";
import { BTN_GHOST, firstName, greeting, Thinking } from "./ui";

// Staff (médico/a y recepción): menú lateral (en el celular, barra inferior y «Más») y una sola
// barra para hablarle a Klavdia, fija abajo en Hoy.

const SECTIONS: Section[] = ["hoy", "chat", "agenda", "pacientes", "consulta", "caja", "catalogo", "stock", "consultorio", "equipo", "importar", "perfil", "mas"];
const SECTION_KEY = "clavdia_section";
/** Stock, Equipo e Importar datos son solo para administradores del consultorio. */
const ADMIN_ONLY: Section[] = ["stock", "equipo", "importar"];
const SECTION_NAME: Partial<Record<Section, string>> = {
  agenda: "Agenda",
  pacientes: "Pacientes",
  caja: "Caja",
  catalogo: "Prácticas y productos",
  stock: "Stock",
  consultorio: "Consultorio",
  equipo: "Equipo",
  importar: "Importar datos",
  perfil: "Mi perfil",
  mas: "Más",
};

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
  const [section, setSection] = useState<Section>("hoy");
  const [consultaAppt, setConsultaAppt] = useState<string | null>(null);
  // "Nueva consulta" desde la ficha: el paciente con el que abrir al entrar en Consulta.
  const [consultaPatient, setConsultaPatient] = useState<string | null>(null);
  // Ficha a abrir al entrar en Pacientes ("Ver ficha" desde Hoy). Se olvida al navegar a otra sección.
  const [fichaId, setFichaId] = useState<string | null>(null);
  // Consulta empezada y sin firmar: no se puede salir de Consulta hasta terminarla.
  const [consultaBusy, setConsultaBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [approvals, refreshApprovals] = usePoll<ApprovalsData>("/api/approvals", 3000);
  const pendingCount = approvals?.pending.length ?? 0;
  // Ciudad del consultorio, debajo de su nombre en el selector.
  const [city, setCity] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/organizations/profile", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && d.ok && setCity(d.organization.city))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [actor.activeOrg?.id, actor.activeOrg?.name]);

  useEffect(() => {
    const restore = () => {
      // Vuelta del OAuth de Mercado Pago: se muestra en Consultorio, donde está la conexión.
      if (new URLSearchParams(window.location.search).has("mp")) return setSection("consultorio");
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

  useEffect(() => {
    if (!consultaBusy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [consultaBusy]);

  useEffect(() => {
    if (!blocked) return;
    const t = setTimeout(() => setBlocked(false), 5000);
    return () => clearTimeout(t);
  }, [blocked]);

  function go(s: Section) {
    if (section === "consulta" && consultaBusy && s !== "consulta") {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    setFichaId(null);
    setSection(s);
    try {
      if (s !== "consulta") localStorage.setItem(SECTION_KEY, s);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-bg">
      <Sidebar actor={actor} aiEnabled={aiEnabled} section={section} pending={pendingCount} city={city} go={go} onLogout={onLogout} />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <main className="flex min-h-0 min-w-0 flex-1">
          {/* Hoy, Chat y Consulta ya traen su propio h1; el resto lo declara acá para lectores de pantalla. */}
          {SECTION_NAME[section] && <h1 className="sr-only">{SECTION_NAME[section]}</h1>}
          {section === "hoy" && (
            <HoyView
              actor={actor}
              approvals={approvals}
              refreshApprovals={refreshApprovals}
              onOpenConsulta={(id) => {
                setConsultaAppt(id);
                go("consulta");
              }}
              onOpenFicha={(id) => {
                go("pacientes");
                setFichaId(id);
              }}
              onNewAppointment={() => go("agenda")}
            />
          )}
          {aiEnabled && section === "chat" && <ChatView actor={actor} thread={thread} />}
          {section === "consulta" && isMedico && (
            <ConsultaView
              actor={actor}
              appointmentId={consultaAppt}
              onAppointmentChange={setConsultaAppt}
              patientId={consultaPatient}
              onPatientOpened={() => setConsultaPatient(null)}
              onInProgressChange={setConsultaBusy}
            />
          )}
          {(section === "agenda" || section === "pacientes" || section === "equipo" || section === "consultorio" || section === "importar" || section === "perfil") && (
            <SystemView
              actor={actor}
              section={section}
              patientId={fichaId}
              onOpenCatalog={() => go("catalogo")}
              onImport={() => go("importar")}
              onGoPatients={() => go("pacientes")}
              onLogout={onLogout}
              onNewConsulta={(id) => {
                setConsultaAppt(null);
                setConsultaPatient(id);
                go("consulta");
              }}
            />
          )}
          {section === "caja" && <CajaView actor={actor} />}
          {section === "catalogo" && <CatalogView actor={actor} />}
          {section === "stock" && isAdmin && <StockView actor={actor} />}
          {section === "mas" && <MoreView actor={actor} aiEnabled={aiEnabled} city={city} go={go} />}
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

        {blocked && (
          <div role="alert" className="fixed inset-x-4 bottom-20 z-50 mx-auto max-w-[420px] rounded-xl bg-fg px-4 py-3 text-[13.5px] text-bg shadow-lg lg:bottom-6">
            Hay una consulta sin terminar. Redactá la nota y firmala para poder ir a otra sección.
          </div>
        )}
        <BottomBar actor={actor} aiEnabled={aiEnabled} section={section} pending={pendingCount} go={go} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat con Klavdia — una vista más, como Agenda o Pacientes
// ---------------------------------------------------------------------------

function ChatView({
  actor,
  thread,
}: {
  actor: Actor;
  thread: ThreadProps;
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

        <div className="shrink-0 px-5 pb-4 pt-2 sm:px-7">
          <div className="mx-auto max-w-[720px]">
            <Composer
              value={thread.input}
              onChange={thread.setInput}
              onSubmit={() => thread.send(thread.input)}
              disabled={busy}
              placeholder="Hablale a Klavdia…"
              variant="barra"
            />
            <p className="mt-2 text-center text-[12px] text-neutral-500">
              Klavdia no da indicaciones médicas: lo clínico lo resolvés vos.
            </p>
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
