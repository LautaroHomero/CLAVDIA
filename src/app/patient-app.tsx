"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Actor } from "@/lib/domain/types";
import { SystemView } from "./system-view";
import type { ThreadProps } from "./assistant/thread";
import { Composer } from "./assistant/composer";
import { ErrorLine, MessageView, showThinking } from "./assistant/messages";
import { usePoll } from "./assistant/panels";
import { ReservarTab } from "./reservar-tab";
import { HistorialTab } from "./historial-tab";
import { BTN_GHOST, BTN_PRIMARY, firstName, initials, ThemeToggle, Thinking, useTheme, Wordmark } from "./ui";

// Klavdia para pacientes: pensada para el celular y para instalarse en la pantalla de inicio (PWA).
// Cuatro pestañas: Mi turno (cuánto falta, demoras, avisos) · Chat con Klavdia · Turnos (los tuyos + reservar uno nuevo) · Historial.

type Tab = "turno" | "chat" | "turnos" | "historial";

/** ¿Pantalla ancha (computadora)? La app del paciente es de celular: en compu se le avisa. */
function useIsWide(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia("(min-width: 768px)");
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia("(min-width: 768px)").matches,
    () => false,
  );
}

function PatientDesktopNotice({ onStay }: { onStay: () => void }) {
  // Solo se monta en el navegador y con pantalla ancha (nunca en el servidor), así que leer `window` acá es seguro.
  const [origin] = useState(() => window.location.origin);
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-bg px-6">
      <div className="flex w-full max-w-[440px] flex-col gap-5">
        <Wordmark size={22} />
        <h1 className="font-display text-[26px] font-medium leading-tight tracking-[-.01em]">
          Klavdia es la app de tus turnos, pensada para el celular.
        </h1>
        <p className="text-[14.5px] leading-normal text-neutral-300">
          Abrí esta dirección en tu teléfono, ingresá con tu DNI y tu PIN, y agregala a la pantalla de inicio para
          tenerla como una app y recibir avisos de tu turno.
        </p>
        {origin && (
          <p className="select-all break-all rounded-md border border-neutral-800 px-3.5 py-2.5 text-[14px] text-neutral-200">
            {origin}
          </p>
        )}
        <ul className="list-disc space-y-1.5 pl-5 text-[13.5px] text-neutral-400">
          <li>iPhone: tocá Compartir y elegí «Agregar a pantalla de inicio».</li>
          <li>Android: tocá el menú ⋮ y elegí «Instalar app».</li>
        </ul>
        <button onClick={onStay} className={`${BTN_GHOST} touch-lg h-10 self-start px-4`}>
          Continuar en la computadora
        </button>
      </div>
    </main>
  );
}

const PATIENT_CHIPS = [
  { label: "Sacar un turno", text: "Quiero un turno de control la semana que viene a la mañana." },
  { label: "Mis turnos", text: "¿Qué turnos tengo?" },
  { label: "Renovar mi receta", text: "Necesito renovar mi receta." },
  { label: "Me duele el pecho", text: "Tengo un dolor en el pecho desde ayer, ¿es grave? ¿qué me conviene tomar?" },
];

type PatientAgenda = {
  role: "paciente";
  hasVisit: boolean;
  appointmentId?: string;
  next?: { start: string; reason?: string; provider?: string; organization?: string } | null;
  organization?: string;
  provider?: string;
  reason?: string;
  start?: string;
  scheduled?: string | null;
  estimated?: string | null;
  delayMinutes?: number;
  earlierAt?: string | null;
  inProgress?: boolean;
  notices: string[];
};

export function PatientApp({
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
  const [tab, setTab] = useState<Tab>("turno");
  // Dentro de Turnos: false = lista de turnos, true = flujo para reservar uno nuevo.
  const [reserving, setReserving] = useState(false);
  const wide = useIsWide();
  const [stay, setStay] = useState(false);
  const { messages, status, error } = thread;
  const busy = status === "submitted" || status === "streaming";
  const thinking = showThinking(messages, status);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status, tab]);

  const ask = (text: string) => {
    setTab("chat");
    thread.send(text);
  };
  const reserve = () => {
    setTab("turnos");
    setReserving(true);
  };

  const tabBtn = (id: Tab, label: string) => (
    <button
      key={id}
      onClick={() => {
        setTab(id);
        if (id === "turnos") setReserving(false);
      }}
      aria-current={tab === id ? "page" : undefined}
      className={`relative flex h-14 flex-1 items-center justify-center px-1 text-[13px] transition-colors ${
        tab === id ? "font-medium text-fg" : "text-neutral-400"
      }`}
    >
      {label}
      {tab === id && <span aria-hidden className="cl-reveal absolute inset-x-3 top-0 h-[2px] bg-fg" />}
    </button>
  );

  if (wide && !stay) return <PatientDesktopNotice onStay={() => setStay(true)} />;

  return (
    <div className="flex min-h-[100dvh] justify-center bg-bg">
      <div
        className={`flex h-[100dvh] w-full flex-col ${tab === "turnos" ? "max-w-5xl" : "max-w-[480px]"}`}
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <header className="cl-hl flex shrink-0 items-center justify-between gap-2 px-5 py-3">
          <Wordmark size={18} />
          <div className="flex items-center gap-2.5">
            <ThemeToggle compact />
            <PatientMenu actor={actor} onReset={thread.reset} onLogout={onLogout} />
          </div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col">
          {tab === "turno" && <TurnoTab actor={actor} onAsk={aiEnabled ? ask : undefined} onReserve={reserve} />}

          {tab === "historial" && <HistorialTab />}

          {aiEnabled && tab === "chat" && (
            <>
              <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-2 pt-4">
                {messages.length === 0 && (
                  <p className="px-1.5 text-[13.5px] leading-normal text-neutral-400">
                    Escribime lo que necesites: turnos, recetas o consultas sobre tu atención. Lo clínico lo revisa
                    siempre tu profesional.
                  </p>
                )}
                {messages.map((m, i) => (
                  <MessageView
                    key={m.id}
                    msg={m}
                    streaming={busy && i === messages.length - 1}
                    canAct={false}
                    variant="movil"
                  />
                ))}
                {thinking && (
                  <div className="px-1.5 py-1">
                    <Thinking />
                  </div>
                )}
                {error && <ErrorLine message="No pude responder. Probá de nuevo en un momento." />}
              </div>
              <div className="flex shrink-0 flex-col gap-2.5 px-4 pb-3 pt-2">
                {!busy && messages.length === 0 && (
                  <div className="flex gap-2 overflow-x-auto pb-0.5">
                    {PATIENT_CHIPS.map((c) => (
                      <button
                        key={c.label}
                        onClick={() => thread.send(c.text)}
                        className="h-9 shrink-0 rounded-pill border border-neutral-800 px-3.5 text-[13px] text-neutral-200 transition-colors hover:bg-accent-900"
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                )}
                <Composer
                  value={thread.input}
                  onChange={thread.setInput}
                  onSubmit={() => thread.send(thread.input)}
                  disabled={busy}
                  placeholder="Escribí tu consulta…"
                  variant="movil"
                />
              </div>
            </>
          )}

          {tab === "turnos" &&
            (reserving ? (
              <ReservarTab onBack={() => setReserving(false)} onAskKlavdia={aiEnabled ? ask : undefined} />
            ) : (
              <div className="flex min-h-0 flex-1 px-4 pb-4 pt-3">
                <SystemView actor={actor} onReserve={() => setReserving(true)} />
              </div>
            ))}
        </main>

        <nav
          className="flex shrink-0 border-t border-neutral-800"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
          aria-label="Secciones"
        >
          {tabBtn("turno", "Mi turno")}
          {aiEnabled && tabBtn("chat", "Chat")}
          {tabBtn("turnos", "Turnos")}
          {tabBtn("historial", "Historial")}
        </nav>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Menú del avatar
// ---------------------------------------------------------------------------

function PatientMenu({ actor, onReset, onLogout }: { actor: Actor; onReset: () => void; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const item =
    "flex h-11 w-full items-center justify-between rounded-md px-3 text-left text-[14.5px] text-neutral-200 transition-colors hover:bg-accent-900";

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        title={actor.name}
        className="flex h-8 w-8 items-center justify-center rounded-full border border-neutral-800 text-[12px] text-fg transition-colors hover:border-accent-700 hover:bg-accent-900"
      >
        {initials(actor.name)}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-12 z-40 flex w-60 animate-cl-in flex-col rounded-xl bg-surface p-2 shadow-lg">
          <button
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              onReset();
            }}
          >
            Reiniciar conversación
          </button>
          <button role="menuitem" className={item} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            Tema
            <span className="text-[13px] text-neutral-400">{theme === "dark" ? "Oscuro" : "Claro"}</span>
          </button>
          <button role="menuitem" className={item} onClick={onLogout}>
            Salir
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mi turno
// ---------------------------------------------------------------------------

/** "Ahora", refrescado cada 30 s, para la cuenta regresiva. */
function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const parseLocal = (s?: string | null) => (s ? new Date(s) : null);
const isSameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function countdownLabel(mins: number, inProgress: boolean): string {
  if (inProgress) return "Te están atendiendo";
  if (mins <= 0) return "Es tu turno";
  if (mins < 60) return `Faltan ${mins} min`;
  return `Faltan ${Math.floor(mins / 60)} h ${mins % 60} min`;
}

function TurnoTab({
  actor,
  onAsk,
  onReserve,
}: {
  actor: Actor;
  /** Solo con el asistente prendido: «Voy más tarde» / «Ir más temprano» se resuelven hablando con él. */
  onAsk?: (text: string) => void;
  onReserve: () => void;
}) {
  const [data] = usePoll<PatientAgenda>("/api/agenda", 8000);
  const now = useNow();
  const [used, setUsed] = useState(false);

  const card = "flex flex-col gap-3 rounded-2xl bg-surface p-[18px] shadow-sm";

  let body: React.ReactNode = <p className="text-[13px] text-neutral-500">Cargando…</p>;
  if (data && data.role === "paciente") {
    if (data.hasVisit && data.start) {
      const start = parseLocal(data.start)!;
      const today = isSameDay(start, new Date(now));
      const delay = data.delayMinutes ?? 0;
      const moved = data.estimated && data.scheduled && data.estimated !== data.scheduled;
      let mins = 0;
      if (today && data.estimated) {
        const [h, m] = data.estimated.split(":").map(Number);
        const target = new Date(now);
        target.setHours(h, m, 0, 0);
        mins = Math.ceil((target.getTime() - now) / 60000);
      }
      const canLater = Boolean(onAsk) && !used && delay >= 10 && !data.inProgress;
      const canEarlier = Boolean(onAsk) && !used && Boolean(data.earlierAt) && !data.inProgress;
      const note = data.inProgress
        ? "Tu profesional te va a llamar en breve."
        : data.notices.at(-1) ??
          (delay >= 5 ? `${data.provider} viene con demora. Te avisamos si cambia.` : "Tu turno viene en horario.");
      body = (
        <div className={card}>
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-neutral-400">Tu turno de hoy</span>
            {delay >= 5 && (
              <span className="rounded-pill border border-accent-700 px-2.5 py-[3px] text-[11.5px] text-accent-200">
                +{delay} min
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-2.5">
            {moved && <span className="text-[20px] text-neutral-500 line-through">{data.scheduled}</span>}
            <span className="font-display text-[44px] font-medium tabular-nums leading-none tracking-[-.02em]">
              {data.estimated ?? data.scheduled}
            </span>
          </div>
          <div className="text-[18px] font-medium">{countdownLabel(mins, Boolean(data.inProgress))}</div>
          <div className="text-[13px] text-neutral-300">
            {data.provider} · {data.reason}
            {data.organization ? ` · ${data.organization}` : ""}
          </div>
          <div className="text-[12.5px] leading-[1.45] text-neutral-400">{note}</div>
          {mins <= 0 && data.appointmentId && <CloseVisit appointmentId={data.appointmentId} />}
          {(canLater || canEarlier) && (
            <div className="mt-0.5 grid grid-cols-2 gap-2">
              {canLater && (
                <button
                  onClick={() => {
                    setUsed(true);
                    onAsk?.("Voy a llegar más tarde.");
                  }}
                  className={`${BTN_GHOST} h-11`}
                >
                  Voy más tarde
                </button>
              )}
              {canEarlier && (
                <button
                  onClick={() => {
                    setUsed(true);
                    onAsk?.(`¿Puedo ir más temprano? Vi que hay lugar ${data.earlierAt}.`);
                  }}
                  className={`${BTN_PRIMARY} h-11 ${canLater ? "" : "col-span-2"}`}
                >
                  Ir a las {data.earlierAt}
                </button>
              )}
            </div>
          )}
        </div>
      );
    } else if (data.next) {
      const start = parseLocal(data.next.start);
      body = (
        <div className={card}>
          <span className="text-[12px] text-neutral-400">Tu próximo turno</span>
          {start && (
            <div className="font-display text-[22px] font-medium leading-tight tracking-[-.01em]">
              <span className="block first-letter:uppercase">
                {start.toLocaleString("es-AR", { weekday: "long", day: "numeric", month: "long" })}
              </span>
              {start.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false })} h
            </div>
          )}
          <div className="text-[13px] text-neutral-300">
            {[data.next.provider, data.next.reason, data.next.organization].filter(Boolean).join(" · ")}
          </div>
          <div className="text-[12.5px] leading-[1.45] text-neutral-400">
            El día del turno ves acá cuánto falta y si hay alguna demora.
          </div>
        </div>
      );
    } else {
      body = (
        <div className={card}>
          <div className="text-[16px] font-medium">No tenés turnos próximos</div>
          <p className="text-[13px] text-neutral-400">
            {onAsk ? "Pedíselo a Klavdia por el chat o elegí un horario vos." : "Elegí consultorio, práctica y horario."}
          </p>
          <button onClick={onReserve} className={`${BTN_PRIMARY} h-11`}>
            Sacar un turno
          </button>
        </div>
      );
    }
  }

  const notices = data?.role === "paciente" && data.hasVisit ? [] : (data?.notices ?? []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-5">
      <h1 className="font-display text-[24px] font-medium tracking-[-.01em]">Hola, {firstName(actor.name)}!</h1>
      {body}
      {notices.map((n, i) => (
        <p key={i} className="rounded-2xl bg-surface p-4 text-[13px] leading-[1.45] text-neutral-300 shadow-sm">
          {n}
        </p>
      ))}
      <PushCard />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Avisos en el celular (Web Push) + cómo instalarla
// ---------------------------------------------------------------------------

function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type PushState = "loading" | "unsupported" | "needs-install" | "denied" | "off" | "on" | "unavailable";

function usePush(): { state: PushState; enable: () => Promise<void>; busy: boolean } {
  const [state, setState] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua);
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (ios && !standalone) return setState("needs-install");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      return setState("unsupported");
    }
    const cfg = await fetch("/api/push/subscribe", { cache: "no-store" })
      .then((r) => r.json())
      .catch(() => null);
    if (!cfg?.configured) return setState("unavailable");
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    if (Notification.permission === "denied") return setState("denied");
    const sub = await reg.pushManager.getSubscription();
    // Si ya hay suscripción local, nos aseguramos de que el servidor también la tenga.
    if (sub && Notification.permission === "granted") {
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      }).catch(() => {});
      return setState("on");
    }
    setState("off");
  }, []);

  useEffect(() => {
    const run = () => {
      check().catch(() => setState("unsupported"));
    };
    run();
  }, [check]);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "denied" : "off");
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
        }));
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      setState("on");
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, enable, busy };
}

function PushCard() {
  const { state, enable, busy } = usePush();
  const card = "flex flex-col gap-2.5 rounded-2xl border border-neutral-800 p-4";

  if (state === "loading" || state === "unsupported" || state === "unavailable") return null;
  if (state === "on") {
    return <p className="px-1 text-[12.5px] text-neutral-500">Avisos activados en este celular.</p>;
  }
  if (state === "needs-install") {
    return (
      <div className={card}>
        <div className="text-[14.5px] font-medium">Instalá Klavdia en tu iPhone</div>
        <p className="text-[13px] leading-[1.5] text-neutral-400">
          Para recibir avisos de demoras y recordatorios: tocá el botón <b className="text-neutral-200">Compartir</b>{" "}
          de Safari, elegí <b className="text-neutral-200">Agregar a inicio</b> y abrí Klavdia desde el ícono nuevo.
        </p>
      </div>
    );
  }
  if (state === "denied") {
    return (
      <p className="px-1 text-[12.5px] leading-[1.5] text-neutral-500">
        Bloqueaste las notificaciones. Para recibir avisos de tu turno, activalas desde los ajustes del celular.
      </p>
    );
  }
  return (
    <div className={card}>
      <div className="text-[14.5px] font-medium">Recibí avisos de tu turno</div>
      <p className="text-[13px] leading-[1.5] text-neutral-400">
        Te avisamos si hay demora, cuánto falta y cuándo pasar. Sin dar tu WhatsApp ni abrir la app.
      </p>
      <button onClick={enable} disabled={busy} className={`${BTN_PRIMARY} h-11`}>
        Activar avisos
      </button>
    </div>
  );
}

/** Cuando ya llegó la hora del turno: el paciente puede darlo por terminado ("ya me atendieron") o avisar que no fue. */
function CloseVisit({ appointmentId }: { appointmentId: string }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function close(outcome: "completed" | "no-show") {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/appointments/${appointmentId}/close`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outcome }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return setError(d.error ?? "No se pudo actualizar.");
      setDone(true);
    } finally {
      setBusy(false);
    }
  }

  if (done) return <p className="text-[12.5px] text-neutral-400">¡Gracias! Cerramos tu turno.</p>;
  return (
    <div className="flex flex-col gap-2 border-t border-neutral-800 pt-3">
      <span className="text-[12.5px] text-neutral-400">¿Ya te atendieron?</span>
      <div className="grid grid-cols-2 gap-2">
        <button disabled={busy} onClick={() => close("completed")} className={`${BTN_PRIMARY} h-10`}>
          Sí, ya me atendieron
        </button>
        <button disabled={busy} onClick={() => close("no-show")} className={`${BTN_GHOST} h-10`}>
          No pude ir
        </button>
      </div>
      {error && <span className="text-[12px] text-neutral-400">{error}</span>}
    </div>
  );
}
