"use client";

import { useEffect, useMemo, useState } from "react";
import { Elapsed } from "./ui";
import { ChargeDialog } from "./charge-form";
import {
  BTN,
  BTN_DARK,
  FIELD,
  localToday,
  pad,
  PatientPicker,
  STATUS_LABEL,
  type CalRowItem,
  type PatientHit,
} from "./system-shared";

// Agenda: semana (o mes) arriba, grilla del día por profesional, panel lateral.
// Tocar una fecha abre su día; tocar un hueco libre abre el turno con ese
// horario elegido; tocar un turno muestra el detalle (reprogramar / cancelar).

const WD_SHORT = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const WD_LONG = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
const REASONS = ["Control", "Primera vez", "Resultados", "Estudio"];

const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s: string) => new Date(`${s}T12:00:00`);
const addDays = (s: string, n: number) => {
  const d = parse(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
const mondayOf = (s: string) => addDays(s, -((parse(s).getDay() + 6) % 7));
// Eje de horas: siempre cubre la jornada (08:00–20:00, de a 30 min) aunque no haya turnos ni
// horarios, así se puede recorrer el día completo; suma los horarios reales que caigan fuera.
const AXIS_START = 8 * 60, AXIS_END = 20 * 60;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** Hora local del navegador, "HH:MM". */
function hmNow(): string {
  const n = new Date();
  return `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}`;
}

function withAxis(real: string[]): string[] {
  const set = new Set(real);
  for (let m = AXIS_START; m < AXIS_END; m += 30) set.add(fromMin(m));
  return [...set].sort((a, b) => toMin(a) - toMin(b));
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dayShort = (s: string) => {
  const d = parse(s);
  return `${cap(WD_LONG[d.getDay()])} ${d.getDate()}`;
};
const dayLong = (s: string) => `${dayShort(s)} de ${MONTHS[parse(s).getMonth()]}`;

interface DayCount {
  date: string;
  appts: number;
  free: number;
}
interface ProviderOpt {
  id: string;
  name: string;
  specialty: string;
}
interface GridResp {
  days: DayCount[];
  providers: ProviderOpt[];
}
interface DayAppt {
  id: string;
  time: string;
  startIso: string;
  /** Instante real (UTC ISO) en que empezó la consulta, si está en curso. */
  startedAt?: string | null;
  /** Hoy: hora estimada y demora (min) de un turno pendiente cuando la agenda viene corrida. */
  estimated?: string | null;
  delayMinutes?: number;
  patientName: string;
  reason: string;
  status: CalRowItem["status"];
  providerId: string;
  providerName: string;
  manage: CalRowItem["manage"];
}
interface FreeSlot {
  slotId: string;
  time: string;
  providerId: string;
  providerName: string;
}
interface DayResp {
  date: string;
  appointments: DayAppt[];
  freeSlots: FreeSlot[];
}

export function MonthCalendar({
  onDone,
}: {
  role?: "medico" | "recepcion";
  onDone: (msg: string) => void;
}) {
  const today = localToday();
  // En el celular la agenda arranca en el día (con la semana arriba): la grilla de 7 columnas no entra.
  const [view, setView] = useState<"week" | "day" | "month">(() => (typeof window !== "undefined" && window.innerWidth < 768 ? "day" : "week"));
  const [date, setDate] = useState(today);
  const [grid, setGrid] = useState<GridResp | null>(null);
  const [rawDay, setDay] = useState<DayResp | null>(null);
  const [rawWeek, setWeek] = useState<Record<string, DayResp>>({});
  const [wprov, setWprov] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [slot, setSlot] = useState<FreeSlot | null>(null);
  const [apptId, setApptId] = useState<string | null>(null);
  const [moving, setMoving] = useState<DayAppt | null>(null);
  const [toast, setToast] = useState("");

  const refresh = () => setNonce((n) => n + 1);

  // Los horarios libres se cargan una vez; con la pantalla abierta, los que van pasando
  // se dejan de ofrecer (si no, se podía tocar un hueco de las 15:00 a las 15:20 y el
  // servidor lo rechazaba). Al volver a la pestaña se recarga todo.
  const [nowHm, setNowHm] = useState(hmNow);
  useEffect(() => {
    const tick = setInterval(() => setNowHm(hmNow()), 30_000);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setNowHm(hmNow());
      refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const isPast = (k: string, t: string) => k < today || (k === today && t < nowHm);
  const day = useMemo(
    () => rawDay && { ...rawDay, freeSlots: rawDay.freeSlots.filter((s) => !isPast(date, s.time)) },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawDay, date, today, nowHm],
  );
  const week = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(rawWeek).map(([k, d]) => [k, { ...d, freeSlots: d.freeSlots.filter((s) => !isPast(k, s.time)) }]),
      ) as Record<string, DayResp>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawWeek, today, nowHm],
  );
  const notify = (msg: string) => {
    onDone(msg);
    setToast(msg);
    refresh();
  };

  // Rango de conteos: la semana visible (día) o la grilla 6×7 del mes.
  const monthFirst = ymd(new Date(parse(date).getFullYear(), parse(date).getMonth(), 1));
  const weekStart = mondayOf(date);
  const from = view !== "month" ? weekStart : mondayOf(monthFirst);
  const to = addDays(from, view !== "month" ? 6 : 41);

  useEffect(() => {
    let alive = true;
    fetch(`/api/calendar-grid?${new URLSearchParams({ from, to })}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && !d.error && setGrid(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [from, to, nonce]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/calendar-grid?${new URLSearchParams({ date })}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && !d.error && setDay(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [date, nonce]);

  // Semana: se trae cada día de la semana visible para armar la grilla de días × horarios.
  useEffect(() => {
    if (view !== "week") return;
    let alive = true;
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    fetch(`/api/calendar-grid?${new URLSearchParams({ dates: days.join(",") })}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { days?: Record<string, DayResp>; error?: string }) => {
        if (alive && d.days) setWeek(d.days);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [view, weekStart, nonce]);

  function goDate(next: string, nextView?: "week" | "day" | "month") {
    setDate(next);
    if (nextView) setView(nextView);
    setDay(null);
    setSlot(null);
    if (!moving) setApptId(null);
    setToast("");
  }
  function shift(dir: 1 | -1) {
    if (view === "week") return goDate(addDays(date, dir * 7));
    if (view === "day") return goDate(addDays(date, dir));
    const d = parse(date);
    goDate(ymd(new Date(d.getFullYear(), d.getMonth() + dir, 1)));
  }

  const countFor = (k: string) => grid?.days.find((x) => x.date === k);
  const occupancy = (c?: DayCount) => {
    const tot = (c?.appts ?? 0) + (c?.free ?? 0);
    return tot ? Math.round(((c?.appts ?? 0) / tot) * 100) : 0;
  };
  const freeLabel = (k: string, c?: DayCount) =>
    k < today || !c ? "" : c.free ? `${c.free} libre${c.free === 1 ? "" : "s"}` : c.appts ? "Completo" : "";

  // Grilla del día: columnas = profesionales con algo ese día; filas = horarios.
  const live = useMemo(() => (day?.appointments ?? []).filter((a) => a.status !== "cancelled"), [day]);
  const columns = useMemo(() => {
    const ids = new Map<string, string>();
    for (const a of live) ids.set(a.providerId, a.providerName);
    for (const s of day?.freeSlots ?? []) ids.set(s.providerId, s.providerName);
    const ordered = (grid?.providers ?? []).filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, name: p.name }));
    for (const [id, name] of ids) if (!ordered.some((p) => p.id === id)) ordered.push({ id, name });
    return ordered;
  }, [live, day, grid]);
  const times = useMemo(
    () => withAxis([...live.map((a) => a.time), ...(day?.freeSlots ?? []).map((s) => s.time)]),
    [live, day],
  );
  // Grilla de la semana: columnas = días; filas = horarios del profesional elegido.
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const weekProviders = useMemo(() => {
    const ids = new Map<string, string>();
    for (const d of Object.values(week)) {
      for (const a of d.appointments) if (a.status !== "cancelled") ids.set(a.providerId, a.providerName);
      for (const sl of d.freeSlots) ids.set(sl.providerId, sl.providerName);
    }
    return [...ids].map(([id, name]) => ({ id, name }));
  }, [week]);
  const wp = wprov && weekProviders.some((p) => p.id === wprov) ? wprov : (weekProviders[0]?.id ?? null);
  const wAppts = (k: string) => (week[k]?.appointments ?? []).filter((a) => a.status !== "cancelled" && a.providerId === wp);
  const wSlots = (k: string) => (week[k]?.freeSlots ?? []).filter((sl) => sl.providerId === wp);
  const visibleDays = weekDays.filter((k, i) => i < 5 || wAppts(k).length + wSlots(k).length > 0);
  const weekHasData = visibleDays.some((k) => wAppts(k).length + wSlots(k).length > 0);
  const weekTimes = weekHasData
    ? withAxis([...new Set(visibleDays.flatMap((k) => [...wAppts(k).map((a) => a.time), ...wSlots(k).map((sl) => sl.time)]))])
    : [];
  const pickWeekAppt = (k: string, a: DayAppt) => {
    setDate(k);
    setDay(week[k] ?? null);
    setApptId(a.id);
    setSlot(null);
    setToast("");
  };
  const pickWeekSlot = (k: string, sl: FreeSlot) => {
    if (moving) return moveTo(sl, k);
    setDate(k);
    setDay(week[k] ?? null);
    setSlot(sl);
    setApptId(null);
    setToast("");
  };
  const evClass = (a: DayAppt) =>
    apptId === a.id || moving?.id === a.id
      ? "cl-ev cl-ev-live"
      : a.status === "completed"
        ? "cl-ev cl-ev-done"
        : a.status === "in-progress"
          ? "cl-ev cl-ev-live"
          : a.status === "no-show"
            ? "cl-ev cl-ev-miss"
            : "cl-ev cl-ev-sched";

  const apptAt = (pid: string, t: string) => live.find((a) => a.providerId === pid && a.time === t);
  const slotAt = (pid: string, t: string) => day?.freeSlots.find((s) => s.providerId === pid && s.time === t);
  const current = apptId ? live.find((a) => a.id === apptId) ?? null : null;

  const [finding, setFinding] = useState(false);
  /** «Nuevo turno» de la barra: abre el panel con el primer horario libre desde el día que se está viendo. */
  async function newFromFirstFree() {
    setMoving(null);
    setApptId(null);
    setToast("");
    const notPast = (k: string, t: string) => !isPast(k, t);
    // Primero lo que ya está cargado en pantalla.
    if (view === "day" && day) {
      const s = [...day.freeSlots].sort((a, b) => a.time.localeCompare(b.time)).find((x) => notPast(date, x.time));
      if (s) return setSlot(s);
    }
    if (view === "week") {
      for (const k of visibleDays) {
        const s = [...wSlots(k)].sort((a, b) => a.time.localeCompare(b.time)).find((x) => notPast(k, x.time));
        if (s) return pickWeekSlot(k, s);
      }
    }
    // Si no, el próximo libre del consultorio (o de mi agenda, si soy médico).
    setFinding(true);
    try {
      const d = await fetch("/api/slots", { cache: "no-store" }).then((r) => r.json());
      const first = (d.slots ?? [])[0] as
        | { slotId: string; start: string; providerId: string; provider: string }
        | undefined;
      if (!first) return setToast("No hay horarios libres en las próximas semanas.");
      const k = first.start.slice(0, 10);
      const fs: FreeSlot = {
        slotId: first.slotId,
        time: first.start.slice(11, 16),
        providerId: first.providerId,
        providerName: first.provider,
      };
      if (view === "week" && mondayOf(k) === weekStart) {
        setWprov(first.providerId);
        pickWeekSlot(k, fs);
      } else {
        goDate(k, "day");
        setSlot(fs);
      }
    } catch {
      setToast("No pude buscar horarios libres.");
    } finally {
      setFinding(false);
    }
  }

  async function moveTo(s: FreeSlot, k: string = date) {
    if (!moving) return;
    const r = await fetch(`/api/appointments/${moving.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ newSlotId: s.slotId }),
    });
    const d = await r.json();
    const who = moving.patientName;
    setMoving(null);
    setApptId(null);
    if (!r.ok || !d.ok) {
      refresh();
      return setToast(d.error ?? "No se pudo reprogramar.");
    }
    notify(d.pending ? d.message ?? "Pedido enviado a revisión." : `Turno de ${who} movido a ${dayShort(k)} · ${s.time}.`);
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button className={navBtn} onClick={() => shift(-1)} aria-label={view === "day" ? "Día anterior" : view === "week" ? "Semana anterior" : "Mes anterior"}>‹</button>
          <button className={navBtn} onClick={() => shift(1)} aria-label={view === "day" ? "Día siguiente" : view === "week" ? "Semana siguiente" : "Mes siguiente"}>›</button>
          <span className="ml-1 font-display text-[20px] font-medium tracking-[-.01em] text-ink max-md:order-first max-md:ml-0 max-md:w-full">
            {view === "day"
              ? dayLong(date)
              : view === "week"
                ? `${parse(weekStart).getDate()} de ${MONTHS[parse(weekStart).getMonth()]} – ${parse(addDays(weekStart, 6)).getDate()} de ${MONTHS[parse(addDays(weekStart, 6)).getMonth()]}`
                : `${cap(MONTHS[parse(date).getMonth()])} ${parse(date).getFullYear()}`}
          </span>
          {view === "day" && date === today && (
            <span className="rounded-md border border-hairline px-1.5 py-0.5 text-[11px] text-muted">hoy</span>
          )}
          <span className="flex-1" />
          <button className={navBtn} onClick={() => goDate(today)}>Hoy</button>
          <div className="flex gap-0.5 rounded-lg border border-hairline p-0.5">
            {(["week", "day", "month"] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`touch-lg rounded-md px-3 py-1 text-[12px] font-semibold transition-colors ${v === "week" ? "max-md:hidden! " : ""}${
                  view === v ? "bg-ink text-bg" : "text-muted hover:text-ink"
                }`}
              >
                {v === "week" ? "Semana" : v === "day" ? "Día" : "Mes"}
              </button>
            ))}
          </div>
          <button
            className={`${BTN_DARK} touch-lg px-3 py-1 text-[13px]`}
            disabled={finding}
            onClick={() => void newFromFirstFree()}
          >
            Nuevo turno
          </button>
        </div>

        {view === "day" ? (
          <>
            <div className="grid grid-cols-7 gap-1.5">
              {Array.from({ length: 7 }, (_, i) => addDays(mondayOf(date), i)).map((k) => {
                const c = countFor(k);
                const on = k === date;
                const past = k < today;
                return (
                  <button
                    key={k}
                    onClick={() => goDate(k)}
                    className={`flex h-[3.75rem] min-w-0 flex-col justify-between rounded-lg border px-1 py-1.5 text-left sm:px-2.5 transition-colors ${
                      on ? "border-ink bg-ink text-bg" : "border-hairline hover:border-hairline-strong"
                    } ${past && !on ? "opacity-55" : ""}`}
                  >
                    <span className="flex flex-col items-start sm:flex-row sm:items-baseline sm:gap-1.5">
                      <span className={`text-[11px] ${on ? "text-bg/70" : "text-muted"}`}>
                        {WD_SHORT[(parse(k).getDay() + 6) % 7]}
                      </span>
                      <span className="text-[15px] font-semibold tabular-nums">{parse(k).getDate()}</span>
                      {k === today && <span className="h-1 w-1 self-center rounded-full bg-current" />}
                    </span>
                    <span className={`flex items-center gap-1.5 text-[10.5px] ${on ? "text-bg/70" : "text-muted"}`}>
                      <span className="h-[3px] flex-1 overflow-hidden rounded-full bg-hairline">
                        <span className="block h-full bg-current" style={{ width: `${occupancy(c)}%` }} />
                      </span>
                      <span className="hidden sm:inline">{freeLabel(k, c)}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {!day && <p className="text-[13px] text-muted">Cargando…</p>}
            {day && columns.length === 0 && (
              <p className="text-[13px] text-muted">No hay agenda para este día.</p>
            )}
            {day && columns.length > 0 && (
              <div className="max-h-[calc(100dvh-20rem)] min-h-[18rem] overflow-y-auto overscroll-contain rounded-lg border border-neutral-800">
              <div
                className="grid text-[13px]"
                style={{ gridTemplateColumns: `52px repeat(${columns.length}, minmax(0,1fr))` }}
              >
                <span className="sticky top-0 z-10 bg-bg" />
                {columns.map((p) => (
                  <span key={p.id} className="sticky top-0 z-10 truncate bg-bg px-2.5 py-2 text-[12px] text-muted">{p.name}</span>
                ))}
                {times.map((t) => (
                  <Row key={t} t={t}>
                    {columns.map((p) => {
                      const a = apptAt(p.id, t);
                      const s = slotAt(p.id, t);
                      const cell = "h-8 w-full truncate rounded-md px-2.5 text-left transition-colors";
                      return (
                        <div key={p.id} className="border-l border-hairline px-1 py-0.5">
                          {a ? (
                            <button
                              onClick={() => {
                                setApptId(a.id);
                                setSlot(null);
                                setToast("");
                              }}
                              className={`${cell} ${
                                apptId === a.id || moving?.id === a.id
                                  ? "bg-ink font-medium text-white"
                                  : a.status === "completed"
                                    ? "cl-ev cl-ev-done"
                                    : a.status === "in-progress"
                                      ? "cl-ev cl-ev-live"
                                      : a.status === "no-show"
                                        ? "cl-ev cl-ev-miss"
                                        : "cl-ev cl-ev-sched"
                              }`}
                            >
                              {a.patientName} <span className="opacity-60">· {a.reason}</span>
                              {a.status === "scheduled" && a.estimated && (a.delayMinutes ?? 0) >= 5 && (
                                <span className="ml-1 font-medium">
                                  · ~{a.estimated} (+{a.delayMinutes} min)
                                </span>
                              )}
                              {a.status === "in-progress" && (
                                <span className="ml-1 font-medium">
                                  · En consulta{a.startedAt ? <> · <Elapsed startedAt={a.startedAt} /></> : null}
                                </span>
                              )}
                            </button>
                          ) : s ? (
                            <button
                              onClick={() => (moving ? moveTo(s) : (setSlot(s), setApptId(null), setToast("")))}
                              className={`${cell} border ${
                                slot?.slotId === s.slotId && !moving
                                  ? "border-dashed border-ink text-ink"
                                  : "border-transparent text-transparent hover:border-hairline-strong hover:text-ink"
                              }`}
                            >
                              {slot?.slotId === s.slotId && !moving ? `${t} · nuevo turno` : moving ? `Mover a las ${t}` : `+ ${t}`}
                            </button>
                          ) : null}
                        </div>
                      );
                    })}
                  </Row>
                ))}
              </div>
              </div>
            )}
          </>
        ) : view === "week" ? (
          <>
            {weekProviders.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {weekProviders.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setWprov(p.id)}
                    className={`touch-lg rounded-pill border px-3 py-1 text-[12px] transition-colors ${
                      wp === p.id ? "border-ink bg-ink text-bg" : "border-hairline text-muted hover:border-hairline-strong hover:text-ink"
                    }`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            )}
            {Object.keys(week).length === 0 && <p className="text-[13px] text-muted">Cargando…</p>}
            {Object.keys(week).length > 0 && weekTimes.length === 0 && (
              <p className="text-[13px] text-muted">No hay agenda para esta semana.</p>
            )}
            {weekTimes.length > 0 && (
              <div className="max-h-[calc(100dvh-17rem)] min-h-[18rem] overflow-auto overscroll-contain rounded-lg border border-neutral-800">
                <div className="min-w-[640px]">
                  <div
                    className="sticky top-0 z-10 grid border-b border-neutral-800 bg-bg"
                    style={{ gridTemplateColumns: `56px repeat(${visibleDays.length}, minmax(0,1fr))` }}
                  >
                    <span />
                    {visibleDays.map((k) => (
                      <button
                        key={k}
                        onClick={() => goDate(k, "day")}
                        className="border-l border-neutral-800 px-3 py-3 text-left transition-colors hover:bg-surface"
                      >
                        <span className="block text-[12px] text-muted">{WD_SHORT[(parse(k).getDay() + 6) % 7]}</span>
                        <span
                          className={`font-display text-[18px] font-medium ${k === today ? "border-b-2 border-ink" : "text-neutral-300"}`}
                        >
                          {parse(k).getDate()}
                        </span>
                      </button>
                    ))}
                  </div>
                  {weekTimes.map((t) => (
                    <div
                      key={t}
                      className="grid border-b border-neutral-800 last:border-b-0"
                      style={{ gridTemplateColumns: `56px repeat(${visibleDays.length}, minmax(0,1fr))` }}
                    >
                      <span className="px-2 pt-2 text-right text-[12px] tabular-nums text-muted">{t}</span>
                      {visibleDays.map((k) => {
                        const a = wAppts(k).find((x) => x.time === t);
                        const sl = wSlots(k).find((x) => x.time === t);
                        return (
                          <div key={k} className="min-h-[60px] border-l border-neutral-800 p-1">
                            {a ? (
                              <button
                                onClick={() => pickWeekAppt(k, a)}
                                className={`${evClass(a)} flex h-full w-full flex-col items-start overflow-hidden rounded-md px-2 py-1.5 text-left text-[12px] leading-tight`}
                              >
                                <b className="max-w-full truncate font-medium">{a.patientName}</b>
                                <span className="max-w-full truncate opacity-80">{a.reason}</span>
                              </button>
                            ) : sl ? (
                              <button
                                onClick={() => pickWeekSlot(k, sl)}
                                className={`h-full min-h-[52px] w-full rounded-md border px-2 py-1.5 text-left text-[12px] transition-colors ${
                                  slot?.slotId === sl.slotId && !moving
                                    ? "border-dashed border-ink text-ink"
                                    : "border-transparent text-transparent hover:border-hairline-strong hover:text-ink"
                                }`}
                              >
                                {slot?.slotId === sl.slotId && !moving ? `${t} · nuevo turno` : moving ? `Mover a las ${t}` : `+ ${t}`}
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="grid grid-cols-7 gap-1.5">
            {WD_SHORT.map((w) => (
              <div key={w} className="pb-1 text-[11px] uppercase tracking-[.08em] text-neutral-500">{w}</div>
            ))}
            {Array.from({ length: 42 }, (_, i) => addDays(from, i)).map((k) => {
              const inMonth = parse(k).getMonth() === parse(date).getMonth();
              const c = countFor(k);
              return (
                <button
                  key={k}
                  onClick={() => goDate(k, "day")}
                  className={`flex min-h-[4.75rem] flex-col justify-between rounded-lg border p-2 text-left transition-colors ${
                    k === date ? "border-ink" : "border-hairline hover:border-hairline-strong"
                  } ${!inMonth || k < today ? "opacity-45" : ""}`}
                >
                  <span className="flex items-center gap-1.5 text-[13px] font-semibold tabular-nums text-ink">
                    {parse(k).getDate()}
                    {k === today && <span className="text-[10px] font-normal text-muted">hoy</span>}
                  </span>
                  {inMonth && (
                    <span className="w-full space-y-1 text-[11px] text-muted">
                      <span className="block">{freeLabel(k, c)}</span>
                      <span className="block h-[3px] overflow-hidden rounded-full bg-hairline">
                        <span className="block h-full bg-muted" style={{ width: `${occupancy(c)}%` }} />
                      </span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <aside
        className={
          moving || slot || current
            ? // En celular el panel queda debajo de la grilla, fuera de vista: se muestra como hoja inferior.
              "fixed inset-x-0 bottom-0 z-40 flex max-h-[78dvh] animate-cl-in flex-col gap-5 overflow-y-auto rounded-t-[18px] border-t border-neutral-800 bg-bg px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5 shadow-lg lg:static lg:z-auto lg:max-h-none lg:min-h-[28rem] lg:animate-none lg:overflow-visible lg:rounded-none lg:border-l lg:border-t-0 lg:bg-transparent lg:px-0 lg:pb-0 lg:pl-6 lg:pt-0 lg:shadow-none"
            : "flex min-h-[28rem] flex-col gap-5 border-t border-neutral-800 pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0"
        }
      >
        {moving ? (
          <>
            <div className="space-y-1">
              <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Reprogramar</p>
              <p className="font-display text-[24px] font-medium leading-tight tracking-[-.01em] text-ink">{moving.patientName}</p>
              <p className="text-[12px] text-muted">Ahora: {moving.time} · {moving.providerName}</p>
            </div>
            <p className="rounded-lg border border-dashed border-hairline-strong p-3 text-[13px] text-ink">
              Tocá un horario libre en la grilla. Podés cambiar de día o abrir el mes sin perder el turno.
            </p>
            {moving.manage.needsApproval && (
              <p className="text-[12px] text-muted">Con menos de 24 h el cambio queda en revisión del profesional.</p>
            )}
            <span className="flex-1" />
            <button className={`${BTN} h-11 text-[14px]`} onClick={() => setMoving(null)}>No mover</button>
          </>
        ) : slot ? (
          <NewAppointment
            date={date}
            slot={slot}
            past={isPast(date, slot.time)}
            onStale={refresh}
            onClose={() => setSlot(null)}
            onDone={(m) => {
              setSlot(null);
              notify(m);
            }}
          />
        ) : current ? (
          <AppointmentDetail
            a={current}
            date={date}
            onClose={() => setApptId(null)}
            onMove={() => setMoving(current)}
            onDone={(m) => {
              setApptId(null);
              notify(m);
            }}
          />
        ) : (
          <DaySummary
            date={date}
            day={day}
            live={live}
            columns={columns}
            toast={toast}
            onPick={(s) => setSlot(s)}
          />
        )}
      </aside>
    </div>
  );
}

const navBtn =
  "touch-lg rounded-md border border-hairline px-2.5 py-1 text-[13px] font-semibold text-ink transition-colors hover:border-ink";

function Row({ t, children }: { t: string; children: React.ReactNode }) {
  return (
    <>
      <span className="pt-1.5 text-[12px] tabular-nums text-muted">{t}</span>
      {children}
    </>
  );
}

function DaySummary({
  date,
  day,
  live,
  columns,
  toast,
  onPick,
}: {
  date: string;
  day: DayResp | null;
  live: DayAppt[];
  columns: { id: string; name: string }[];
  toast: string;
  onPick: (s: FreeSlot) => void;
}) {
  return (
    <>
      <div className="space-y-1">
        <p className="text-[15px] font-semibold text-ink">{dayLong(date)}</p>
        {day && (
          <p className="text-[12px] text-muted">
            {live.length} turno{live.length === 1 ? "" : "s"} · {day.freeSlots.length} libre
            {day.freeSlots.length === 1 ? "" : "s"}
          </p>
        )}
      </div>
      {toast && <p className="rounded-lg border border-hairline p-3 text-[13px] text-ink">{toast}</p>}
      <div>
        {columns.map((p) => {
          const n = live.filter((a) => a.providerId === p.id).length;
          const first = day?.freeSlots.filter((s) => s.providerId === p.id).sort((a, b) => a.time.localeCompare(b.time))[0];
          return (
            <div key={p.id} className="flex items-center gap-3 border-b border-hairline py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-ink">{p.name}</p>
                <p className="text-[12px] text-muted">{n} turno{n === 1 ? "" : "s"}</p>
              </div>
              {first ? (
                <button className={BTN} onClick={() => onPick(first)}>Primer libre {first.time}</button>
              ) : (
                <span className="text-[12px] text-muted">Completo</span>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-[12px] leading-relaxed text-muted">
        Tocá un horario libre para dar un turno, o un turno para verlo. Cambiá de día desde la semana o el mes.
      </p>
    </>
  );
}

type CatalogItem = {
  id: string;
  kind: string;
  name: string;
  amount: number;
  providerId: string | null;
  active: boolean;
  durationMinutes: number | null;
};
const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;

function NewAppointment({
  date,
  slot,
  past,
  onStale,
  onClose,
  onDone,
}: {
  date: string;
  slot: FreeSlot;
  /** El horario elegido ya pasó mientras el panel estaba abierto. */
  past: boolean;
  /** La agenda en pantalla quedó vieja (el horario se ocupó o pasó): recargarla. */
  onStale: () => void;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null);
  const [itemId, setItemId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Prácticas del catálogo que atiende este profesional (fijan precio y duración del turno).
  useEffect(() => {
    let alive = true;
    fetch("/api/catalog", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && setCatalog(d.ok ? (d.items as CatalogItem[]) : []))
      .catch(() => alive && setCatalog([]));
    return () => {
      alive = false;
    };
  }, []);
  const items = useMemo(
    () =>
      (catalog ?? []).filter(
        (i) =>
          i.active &&
          (i.kind === "consulta" || i.kind === "tratamiento") &&
          (!i.providerId || i.providerId === slot.providerId),
      ),
    [catalog, slot.providerId],
  );
  // Si el profesional cambia (otro hueco), la práctica elegida puede no servir: se vuelve a la primera.
  const item = items.find((i) => i.id === itemId) ?? items[0] ?? null;

  async function book() {
    if (!patient) return;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/appointments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slotId: slot.slotId,
          patientId: patient.patientId,
          itemId: item?.id,
          // Sin motivo escrito, el turno lleva el nombre de la práctica (o «Control» si no hay catálogo).
          reason: reason.trim() || item?.name || "Control",
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo agendar.");
        // 409/404: alguien más lo tomó o ya pasó; la grilla se pone al día.
        if (r.status === 409 || r.status === 404 || r.status === 400) onStale();
        return;
      }
      onDone(`Turno agendado: ${dayShort(date)} · ${slot.time} · ${patient.fullName}. Klavdia le confirma por WhatsApp.`);
    } catch {
      setError("No se pudo agendar. Revisá la conexión.");
    } finally {
      setBusy(false);
    }
  }

  const chip = (on: boolean) =>
    `rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
      on ? "border-ink bg-ink text-bg" : "border-hairline text-muted hover:border-hairline-strong hover:text-ink"
    }`;

  return (
    <>
      <div className="flex items-center justify-between">
        <p className="text-[16px] font-semibold text-ink">Nuevo turno</p>
        <button className="text-[12px] text-muted hover:text-ink" onClick={onClose}>Cerrar</button>
      </div>
      <div className="space-y-1.5">
        <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Horario</p>
        <div className="rounded-md border border-ink px-2.5 py-2">
          <p className="text-[14px] text-ink">{dayShort(date)} · {slot.time}</p>
          <p className="text-[12px] text-muted">{slot.providerName} · tocá otro hueco para cambiar</p>
        </div>
      </div>
      <div className="space-y-1.5">
        <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Paciente</p>
        <PatientPicker selected={patient} onSelect={setPatient} autoFocus />
      </div>
      {items.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Práctica</p>
          <div className="flex flex-wrap gap-1.5">
            {items.map((i) => (
              <button key={i.id} aria-pressed={item?.id === i.id} onClick={() => setItemId(i.id)} className={chip(item?.id === i.id)}>
                {i.name} · <span className="tabular-nums">{ars(i.amount)}</span>
                {i.durationMinutes ? ` · ${i.durationMinutes} min` : ""}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Motivo</p>
        <div className="flex flex-wrap gap-1.5">
          {REASONS.map((m) => (
            <button key={m} aria-pressed={reason === m} onClick={() => setReason(m)} className={chip(reason === m)}>
              {m}
            </button>
          ))}
        </div>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={item ? `Opcional · si no, «${item.name}»` : "Otro motivo"}
          aria-label="Motivo"
          className={FIELD}
        />
      </div>
      <span className="flex-1" />
      {past && (
        <p role="alert" className="rounded-md border border-[#c0392b]/40 px-2.5 py-2 text-[12px] text-[#c0392b]">
          Ese horario ya pasó. Tocá otro hueco libre en la grilla.
        </p>
      )}
      <button className={`${BTN_DARK} h-11 text-[14px]`} disabled={busy || !patient || past} onClick={book}>
        {past ? "Horario vencido" : patient ? `Agendar ${WD_SHORT[(parse(date).getDay() + 6) % 7]} ${parse(date).getDate()} · ${slot.time}` : "Elegí un paciente"}
      </button>
      <p className="-mt-2 text-center text-[11px] text-muted">Klavdia le confirma al paciente por WhatsApp.</p>
      {error && (
        <p role="alert" className="text-[12px] text-[#c0392b]">
          {error}
        </p>
      )}
    </>
  );
}

function AppointmentDetail({
  a,
  date,
  onClose,
  onMove,
  onDone,
}: {
  a: DayAppt;
  date: string;
  onClose: () => void;
  onMove: () => void;
  onDone: (msg: string) => void;
}) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [charging, setCharging] = useState<"cobro" | "seña" | null>(null);
  const canAct = a.manage.canCancel || a.manage.canReschedule;
  // Ya llegó la hora y nadie lo cerró: se puede dar por atendido o por ausente (si no, a la hora se marca ausente solo).
  const open = a.status === "scheduled" || a.status === "in-progress";
  const nowLocal = new Date();
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const nowIso = `${nowLocal.getFullYear()}-${pad2(nowLocal.getMonth() + 1)}-${pad2(nowLocal.getDate())}T${pad2(nowLocal.getHours())}:${pad2(nowLocal.getMinutes())}`;
  const started = open && `${date}T${a.time}` <= nowIso;

  async function close(outcome: "completed" | "no-show") {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/appointments/${a.id}/close`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outcome }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return setError(d.error ?? "No se pudo cerrar el turno.");
      onDone(outcome === "completed" ? `Turno de ${a.patientName} marcado como atendido.` : `Turno de ${a.patientName} marcado como ausente.`);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/appointments/${a.id}`, { method: "DELETE" });
      const d = await r.json();
      if (!r.ok || !d.ok) return setError(d.error ?? "No se pudo cancelar.");
      onDone(
        d.pending
          ? d.message ?? "Pedido enviado a revisión."
          : `Turno de ${a.patientName} (${a.time}) cancelado. Klavdia le avisó y el horario quedó libre.`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">
          Turno · {STATUS_LABEL[a.status]}
          {a.status === "in-progress" && a.startedAt && <> · <Elapsed startedAt={a.startedAt} /></>}
        </p>
        <button className="text-[12px] text-muted hover:text-ink" onClick={onClose}>Cerrar</button>
      </div>
      <div className="space-y-1">
        <p className="font-display text-[24px] font-medium leading-tight tracking-[-.01em] text-ink">{a.patientName}</p>
        <p className="text-[14px] text-ink">
          {dayLong(date)} · {a.time}
          {a.status === "scheduled" && a.estimated && (a.delayMinutes ?? 0) >= 5 && (
            <span className="font-medium">
              {" "}
              → ~{a.estimated} (+{a.delayMinutes} min)
            </span>
          )}
        </p>
        <p className="text-[12px] text-muted">{a.providerName} · {a.reason}</p>
      </div>
      <span className="flex-1" />
      {charging && (
        <ChargeDialog
          appointmentId={a.id}
          who={`${a.patientName} · ${a.providerName}`}
          kind={charging}
          onClose={() => setCharging(null)}
          onDone={(m) => {
            setCharging(null);
            onDone(m);
          }}
        />
      )}
      {(a.status === "scheduled" || a.status === "completed") && !ask && (
        <div className="flex gap-2">
          {a.status === "scheduled" && (
            <button className={`${BTN} h-10 flex-1 text-[13px]`} onClick={() => setCharging("seña")}>
              Cobrar seña
            </button>
          )}
          <button className={`${BTN} h-10 flex-1 text-[13px]`} onClick={() => setCharging("cobro")}>
            {a.status === "completed" ? "Cobrar" : "Cobrar ahora"}
          </button>
        </div>
      )}
      {a.manage.blockedReason && !canAct && <p className="text-[12px] text-muted">{a.manage.blockedReason}</p>}
      {started && !ask && (
        <div className="flex flex-col gap-2">
          <button className={`${BTN_DARK} py-2.5 text-[13px]`} disabled={busy} onClick={() => close("completed")}>
            Marcar atendido
          </button>
          <button className={`${BTN} py-2.5 text-[13px]`} disabled={busy} onClick={() => close("no-show")}>
            No vino
          </button>
        </div>
      )}
      {canAct && !ask && !started && (
        <div className="flex flex-col gap-2">
          {a.manage.canReschedule && (
            <button className={`${BTN} h-11 text-[14px]`} onClick={onMove}>Reprogramar</button>
          )}
          {a.manage.canCancel && (
            <button className="py-2 text-[12px] font-semibold text-muted hover:text-ink" onClick={() => setAsk(true)}>
              Cancelar turno
            </button>
          )}
          {a.manage.needsApproval && (
            <p className="text-[11px] text-muted">Con menos de 24 h el cambio queda en revisión del profesional.</p>
          )}
        </div>
      )}
      {ask && (
        <div className="space-y-2 rounded-lg bg-canvas p-3">
          <p className="text-[13px] text-ink">¿Cancelar el turno de {a.patientName}? Klavdia le avisa y libera el horario.</p>
          <div className="flex gap-2">
            <button className={BTN_DARK} disabled={busy} onClick={cancel}>Sí, cancelar</button>
            <button className={BTN} disabled={busy} onClick={() => setAsk(false)}>No</button>
          </div>
        </div>
      )}
      {error && <p className="text-[12px] text-[#c0392b]">{error}</p>}
    </>
  );
}
