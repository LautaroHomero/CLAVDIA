"use client";

import { useEffect, useMemo, useState } from "react";
import { BTN, BTN_DARK, CARD } from "./system-shared";

// Horario de atención de un profesional: la semana habitual + días especiales (que le ganan a
// la semana ese día). Se usa en "Mi perfil" (el propio médico) y en "Profesionales" (secretaría
// / admin editando el de otro) — ver `system-view.tsx`.
//
// Pensado para alguien que no es técnico: cada día se prende o apaga y se elige "de … a …"
// en saltos de 30 min. Si dos horarios se pisan, el servidor los une. Abajo, cuánto dura cada
// turno y el descanso entre uno y otro.

type Range = { startTime: string; endTime: string };
type WeekRule = Range & { weekday: number };
type Timing = { slotMinutes: string; breakMinutes: string };
type Override = { date: string; closed: boolean; windows: Range[] };

const WEEKDAYS = [
  { value: 1, label: "Lunes", short: "lun" },
  { value: 2, label: "Martes", short: "mar" },
  { value: 3, label: "Miércoles", short: "mié" },
  { value: 4, label: "Jueves", short: "jue" },
  { value: 5, label: "Viernes", short: "vie" },
  { value: 6, label: "Sábado", short: "sáb" },
  { value: 0, label: "Domingo", short: "dom" },
];
const DEFAULT_RANGE: Range = { startTime: "09:00", endTime: "13:00" };
const AFTERNOON: Range = { startTime: "15:00", endTime: "19:00" };
const OVERRIDE_HORIZON_DAYS = 120;

/** 06:00 … 23:30 de a 30 min. */
const TIMES = Array.from({ length: 36 }, (_, i) => {
  const m = 6 * 60 + i * 30;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});

const pad = (n: number) => String(n).padStart(2, "0");
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const addDays = (dateStr: string, n: number) => {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const weekdayOf = (date: string) => new Date(date + "T12:00:00").getDay();
const longDate = (date: string) => {
  const s = new Date(date + "T12:00:00").toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** "09:00" → "9", "13:30" → "13:30". */
const hh = (t: string) => (t.endsWith(":00") ? String(Number(t.slice(0, 2))) : `${Number(t.slice(0, 2))}:${t.slice(3)}`);
const describe = (ranges: Range[]) =>
  ranges.length === 0 ? "No atiende" : ranges.map((r) => `de ${hh(r.startTime)} a ${hh(r.endTime)}`).join(" y ");
const sortRanges = (rs: Range[]) => [...rs].sort((a, b) => a.startTime.localeCompare(b.startTime));
const rangeError = (rs: Range[]) => (rs.some((r) => r.endTime <= r.startTime) ? "La hora de fin tiene que ser después de la de inicio." : "");
const sameRanges = (a: Range[], b: Range[]) =>
  a.length === b.length && sortRanges(a).every((r, i) => r.startTime === sortRanges(b)[i].startTime && r.endTime === sortRanges(b)[i].endTime);

/** "Lunes a viernes de 9 a 13 · sábado de 9 a 12" — agrupa días seguidos con el mismo horario. */
function summarize(week: Map<number, Range[]>): string {
  const parts: string[] = [];
  let i = 0;
  while (i < WEEKDAYS.length) {
    const rs = week.get(WEEKDAYS[i].value) ?? [];
    let j = i;
    while (j + 1 < WEEKDAYS.length && sameRanges(week.get(WEEKDAYS[j + 1].value) ?? [], rs)) j++;
    if (rs.length) {
      const days = j === i ? WEEKDAYS[i].label : j === i + 1 ? `${WEEKDAYS[i].label} y ${WEEKDAYS[j].label.toLowerCase()}` : `${WEEKDAYS[i].label} a ${WEEKDAYS[j].label.toLowerCase()}`;
      parts.push(`${parts.length ? days.toLowerCase() : days} ${describe(rs)}`);
    }
    i = j + 1;
  }
  return parts.length ? parts.join(" · ") : "Todavía no tiene horario: no se le pueden dar turnos.";
}

type Notice = { kind: "ok" | "error"; text: string } | null;

export function ProviderScheduleCard({
  providerId,
  canEdit,
  onDone,
  startOpen = false,
}: {
  providerId: string;
  canEdit: boolean;
  onDone: (msg: string) => void;
  /** Abierto de entrada (cuando quien lo muestra ya tiene su propio "abrir/cerrar"). */
  startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [saved, setSaved] = useState<Map<number, Range[]> | null>(null);
  const [draft, setDraft] = useState<Map<number, Range[]> | null>(null);
  const [overrides, setOverrides] = useState<Override[] | null>(null);
  const [savedTiming, setSavedTiming] = useState<Timing>({ slotMinutes: "30", breakMinutes: "0" });
  const [timing, setTiming] = useState<Timing>(savedTiming);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const from = todayStr();
    Promise.all([
      fetch(`/api/providers/${providerId}/schedule`, { cache: "no-store" }).then((r) => r.json()),
      fetch(`/api/providers/${providerId}/schedule/overrides?from=${from}&to=${addDays(from, OVERRIDE_HORIZON_DAYS)}`, {
        cache: "no-store",
      }).then((r) => r.json()),
    ])
      .then(([rulesRes, overridesRes]) => {
        if (cancelled) return;
        if (!rulesRes.ok) return setNotice({ kind: "error", text: rulesRes.error ?? "No se pudo cargar el horario." });
        const week = toWeek(rulesRes.rules);
        setSaved(week);
        setDraft(week);
        const t = { slotMinutes: String(rulesRes.slotMinutes), breakMinutes: String(rulesRes.breakMinutes) };
        setSavedTiming(t);
        setTiming(t);
        setOverrides(overridesRes.ok ? overridesRes.overrides : []);
      })
      .catch(() => !cancelled && setNotice({ kind: "error", text: "No se pudo cargar el horario." }));
    return () => {
      cancelled = true;
    };
  }, [open, providerId]);

  const weekDirty = useMemo(
    () => Boolean(saved && draft && WEEKDAYS.some((w) => !sameRanges(saved.get(w.value) ?? [], draft.get(w.value) ?? []))),
    [saved, draft],
  );
  const dirty = weekDirty || timing.slotMinutes !== savedTiming.slotMinutes || timing.breakMinutes !== savedTiming.breakMinutes;
  const invalid = draft ? WEEKDAYS.some((w) => rangeError(draft.get(w.value) ?? [])) : false;

  function setDay(weekday: number, ranges: Range[]) {
    setNotice(null);
    setDraft((prev) => new Map(prev ?? []).set(weekday, ranges));
  }

  function savedMessage(base: string, conflicts: number) {
    return conflicts > 0
      ? `${base} Ojo: ${conflicts} turno(s) ya dados quedan fuera del nuevo horario; no se tocaron, revisalos en la Agenda.`
      : base;
  }

  async function saveWeek() {
    if (!draft) return;
    setBusy(true);
    setNotice(null);
    try {
      const rules: WeekRule[] = WEEKDAYS.flatMap((w) => (draft.get(w.value) ?? []).map((r) => ({ weekday: w.value, ...r })));
      const r = await fetch(`/api/providers/${providerId}/schedule`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rules, slotMinutes: Number(timing.slotMinutes), breakMinutes: Number(timing.breakMinutes) }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return setNotice({ kind: "error", text: d.error ?? "No se pudo guardar. Probá de nuevo." });
      const week = toWeek(d.rules);
      setSaved(week);
      setDraft(week);
      setSavedTiming(timing);
      const msg = savedMessage("Listo: el horario quedó guardado y ya se pueden dar turnos en esos horarios.", d.conflicts ?? 0);
      setNotice({ kind: "ok", text: msg });
      onDone(msg);
    } catch {
      setNotice({ kind: "error", text: "No se pudo conectar. Probá de nuevo." });
    } finally {
      setBusy(false);
    }
  }

  async function saveDay(date: string, spec: { closed: true } | { windows: Range[] }) {
    setBusy(true);
    setNotice(null);
    try {
      const r = await fetch(`/api/providers/${providerId}/schedule/overrides/${date}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(spec),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setNotice({ kind: "error", text: d.error ?? "No se pudo guardar ese día." });
        return false;
      }
      setOverrides((prev) => {
        const rest = (prev ?? []).filter((o) => o.date !== date);
        const next: Override = "closed" in spec ? { date, closed: true, windows: [] } : { date, closed: false, windows: spec.windows };
        return [...rest, next].sort((a, b) => a.date.localeCompare(b.date));
      });
      const msg = savedMessage(`Listo: el ${longDate(date).toLowerCase()} quedó ${"closed" in spec ? "sin atención" : describe(sortRanges(spec.windows))}.`, d.conflicts ?? 0);
      setNotice({ kind: "ok", text: msg });
      onDone(msg);
      return true;
    } catch {
      setNotice({ kind: "error", text: "No se pudo conectar. Probá de nuevo." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function clearDay(date: string) {
    setBusy(true);
    setNotice(null);
    try {
      const r = await fetch(`/api/providers/${providerId}/schedule/overrides/${date}`, { method: "DELETE" });
      const d = await r.json();
      if (!r.ok || !d.ok) return setNotice({ kind: "error", text: d.error ?? "No se pudo actualizar." });
      setOverrides((prev) => (prev ?? []).filter((o) => o.date !== date));
      const msg = `El ${longDate(date).toLowerCase()} vuelve al horario habitual.`;
      setNotice({ kind: "ok", text: msg });
      onDone(msg);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <aside className={CARD}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[14px] font-medium tracking-tight text-ink">Horario de trabajo</h3>
          <button className={BTN} onClick={() => setOpen(true)}>
            {canEdit ? "Cambiar horario" : "Ver horario"}
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className={CARD}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[14px] font-medium tracking-tight text-ink">Horario de trabajo</h3>
        <button
          className={BTN}
          onClick={() => {
            if (dirty && !confirm("Tenés cambios sin guardar. ¿Cerrar igual?")) return;
            setOpen(false);
            setNotice(null);
          }}
        >
          Cerrar
        </button>
      </div>

      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-md px-3 py-2 text-[13px] ${
            notice.kind === "error" ? "border border-neutral-500 bg-neutral-900 text-fg" : "bg-accent-900 text-accent-200"
          }`}
        >
          {notice.text}
        </p>
      )}

      {!draft || !saved || !overrides ? (
        <p className="text-[12px] text-muted">Cargando…</p>
      ) : (
        <>
          <section className="flex flex-col gap-1">
            <p className="text-[13px] font-medium text-ink">Patrón semanal</p>
            <p className="text-[12.5px] text-muted">{summarize(saved)}</p>
            <div className="mt-1 divide-y divide-neutral-800">
              {WEEKDAYS.map((wd) => (
                <DayEditor
                  key={wd.value}
                  label={wd.label}
                  ranges={draft.get(wd.value) ?? []}
                  disabled={!canEdit || busy}
                  onChange={(rs) => setDay(wd.value, rs)}
                />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-4">
              {(
                [
                  ["slotMinutes", "Duración del turno (min)", 10, 240],
                  ["breakMinutes", "Descanso entre turnos (min)", 0, 60],
                ] as const
              ).map(([key, label, min, max]) => (
                <label key={key} className="flex flex-col gap-1 text-[12.5px] text-muted">
                  {label}
                  <input
                    type="number"
                    min={min}
                    max={max}
                    step={5}
                    value={timing[key]}
                    disabled={!canEdit || busy}
                    onChange={(e) => (setNotice(null), setTiming((t) => ({ ...t, [key]: e.target.value })))}
                    className="h-8 w-28 rounded-md border border-neutral-800 bg-transparent px-2 text-[13px] tabular-nums text-fg focus:border-accent-700 focus:outline-none disabled:opacity-60 light:border-transparent light:bg-neutral-900"
                  />
                </label>
              ))}
            </div>
            <p className="text-[12px] text-muted">Los turnos ya dados no cambian. Una práctica más larga toma los turnos seguidos que necesite.</p>
            {canEdit && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button className={BTN_DARK} disabled={busy || !dirty || invalid} onClick={saveWeek}>
                  {busy ? "Guardando…" : "Guardar horario"}
                </button>
                {dirty && (
                  <button className={BTN} disabled={busy} onClick={() => (setDraft(saved), setTiming(savedTiming), setNotice(null))}>
                    Descartar cambios
                  </button>
                )}
                <span className="text-[12px] text-muted">
                  {invalid ? "Revisá los horarios marcados." : dirty ? "Hay cambios sin guardar." : "Sin cambios."}
                </span>
              </div>
            )}
          </section>

          <SpecialDays
            overrides={overrides}
            weekly={saved}
            canEdit={canEdit}
            busy={busy}
            onSave={saveDay}
            onClear={clearDay}
          />
        </>
      )}
    </aside>
  );
}

function toWeek(rules: WeekRule[]): Map<number, Range[]> {
  const m = new Map<number, Range[]>(WEEKDAYS.map((w) => [w.value, []]));
  for (const r of rules) m.get(r.weekday)?.push({ startTime: r.startTime, endTime: r.endTime });
  for (const [k, v] of m) m.set(k, sortRanges(v));
  return m;
}

/** Un día: interruptor "atiende" + uno o dos horarios "de … a …". */
function DayEditor({
  label,
  ranges,
  disabled,
  onChange,
}: {
  label: string;
  ranges: Range[];
  disabled: boolean;
  onChange: (rs: Range[]) => void;
}) {
  const on = ranges.length > 0;
  const err = rangeError(ranges);
  const setRange = (i: number, r: Range) => onChange(ranges.map((x, k) => (k === i ? r : x)));

  return (
    <div className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-start sm:gap-4">
      <label className="flex w-36 shrink-0 cursor-pointer items-center gap-2.5 pt-1.5">
        <Switch checked={on} disabled={disabled} onChange={(v) => onChange(v ? [DEFAULT_RANGE] : [])} label={`${label}: atiende`} />
        <span className={`text-[14.5px] ${on ? "text-ink" : "text-muted"}`}>{label}</span>
      </label>
      {!on ? (
        <span className="pt-1.5 text-[13px] text-muted">No atiende</span>
      ) : (
        <div className="flex flex-col gap-1.5">
          {ranges.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
              {i > 0 && <span>y</span>}
              <span>de</span>
              <TimeSelect value={r.startTime} disabled={disabled} onChange={(v) => setRange(i, { ...r, startTime: v })} label={`${label}: desde`} />
              <span>a</span>
              <TimeSelect value={r.endTime} disabled={disabled} onChange={(v) => setRange(i, { ...r, endTime: v })} label={`${label}: hasta`} />
              {ranges.length > 1 && !disabled && (
                <button className="px-1.5 text-[12px] text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => onChange(ranges.filter((_, k) => k !== i))}>
                  quitar
                </button>
              )}
            </div>
          ))}
          {!disabled && ranges.length < 2 && (
            <button
              className="self-start text-[12px] text-muted underline-offset-2 hover:text-ink hover:underline"
              onClick={() => onChange([...ranges, ranges[0].endTime < AFTERNOON.startTime ? AFTERNOON : { startTime: ranges[0].endTime, endTime: "20:00" }])}
            >
              + otro horario
            </button>
          )}
          {err && <span className="text-[12px] text-fg">{err}</span>}
        </div>
      )}
    </div>
  );
}

function TimeSelect({ value, disabled, onChange, label }: { value: string; disabled: boolean; onChange: (v: string) => void; label: string }) {
  const options = TIMES.includes(value) ? TIMES : [...TIMES, value].sort();
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-8 w-[5.5rem] rounded-md border border-neutral-800 bg-transparent px-2 text-[13px] tabular-nums text-fg transition-colors focus:border-accent-700 focus:outline-none disabled:opacity-60 light:border-transparent light:bg-neutral-900">
      {options.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  );
}

function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{ width: 36, height: 20, minWidth: 36, minHeight: 20, padding: 0 }}
      className={`relative shrink-0 rounded-full border transition-colors disabled:opacity-50 ${checked ? "border-accent bg-accent" : "border-neutral-600 bg-transparent"}`}
    >
      <span
        style={{ width: 14, height: 14, top: 2, left: checked ? 18 : 2 }}
        className={`absolute rounded-full transition-[left] ${checked ? "bg-bg" : "bg-neutral-500"}`}
      />
    </button>
  );
}

/** Un día puntual distinto de la semana: se queda más, sale antes, feriado, vacaciones. */
function SpecialDays({
  overrides,
  weekly,
  canEdit,
  busy,
  onSave,
  onClear,
}: {
  overrides: Override[];
  weekly: Map<number, Range[]>;
  canEdit: boolean;
  busy: boolean;
  onSave: (date: string, spec: { closed: true } | { windows: Range[] }) => Promise<boolean>;
  onClear: (date: string) => void;
}) {
  const [date, setDate] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);

  function pick(d: string) {
    setDate(d);
    if (!d) return;
    const o = overrides.find((x) => x.date === d);
    setRanges(o ? (o.closed ? [] : sortRanges(o.windows)) : (weekly.get(weekdayOf(d)) ?? []));
  }

  const upcoming = overrides.filter((o) => o.date >= todayStr());

  return (
    <section className="flex flex-col gap-2 border-t border-hairline pt-3">
      <p className="text-[13px] font-medium text-ink">Excepciones por día</p>
      <p className="text-[12.5px] text-muted">
        Para un día que atiende distinto: se queda más, sale antes, feriado o vacaciones. Ese día manda sobre la semana habitual.
      </p>

      {upcoming.length > 0 && (
        <ul className="flex flex-col divide-y divide-neutral-800 rounded-md border border-neutral-800">
          {upcoming.map((o) => (
            <li key={o.date} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1">
                <span className="text-ink">{longDate(o.date)}</span>
                <span className="text-muted"> · {o.closed ? "No atiende" : describe(sortRanges(o.windows))}</span>
              </span>
              {canEdit && (
                <>
                  <button className={BTN} disabled={busy} onClick={() => pick(o.date)}>
                    Cambiar
                  </button>
                  <button className={BTN} disabled={busy} onClick={() => onClear(o.date)}>
                    Volver al habitual
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <div className="flex flex-col gap-2 rounded-md bg-bg/40 p-3">
          <label className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            Elegí el día
            <input type="date" value={date} min={todayStr()} onChange={(e) => pick(e.target.value)} className="h-8 rounded-md border border-neutral-800 bg-transparent px-2 text-[13px] text-fg focus:border-accent-700 focus:outline-none light:border-transparent light:bg-neutral-900" />
          </label>
          {date && (
            <>
              <p className="text-[12.5px] text-muted">
                <span className="text-ink">{longDate(date)}</span> · habitualmente {describe(weekly.get(weekdayOf(date)) ?? []).toLowerCase()}.
              </p>
              <DayEditor label="Ese día" ranges={ranges} disabled={busy} onChange={setRanges} />
              <div className="flex flex-wrap gap-2">
                <button
                  className={BTN_DARK}
                  disabled={busy || Boolean(rangeError(ranges))}
                  onClick={async () => {
                    if (await onSave(date, ranges.length ? { windows: ranges } : { closed: true })) setDate("");
                  }}
                >
                  {ranges.length ? "Guardar este día" : "Guardar: ese día no atiende"}
                </button>
                <button className={BTN} disabled={busy} onClick={() => setDate("")}>
                  Cancelar
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
