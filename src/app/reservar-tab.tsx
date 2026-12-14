"use client";

import { useEffect, useMemo, useState } from "react";
import { BTN_GHOST, BTN_PRIMARY, SECTION_TITLE, Spinner } from "./ui";
import type { CoverageCheck } from "@/lib/domain/insurance-match";
import { chipCls, dayLabel, dayParts, DayStrip, FIELD, hhmm, Sheet, TimeChips } from "./booking-ui";

type SearchItem = { itemId: string; name: string; amount: number; durationMinutes: number | null };
type SearchSlot = { slotId: string; start: string; durationMinutes: number };
type SearchProvider = {
  providerId: string;
  name: string;
  specialty: string;
  /** ¿Atiende la cobertura del paciente? null = sin datos. */
  coverage: CoverageCheck | null;
  items: SearchItem[];
  slots: SearchSlot[];
};
type SearchOrg = { organizationId: string; name: string; address: string; city: string; providers: SearchProvider[] };
type MyOrg = { organizationId: string; name: string; address: string; city: string; bookable: boolean; lastVisit: string | null };
type DirOrg = {
  organizationId: string;
  name: string;
  address: string;
  city: string;
  specialties: string[];
  mine: boolean;
  coverage: CoverageCheck | null;
};

type PickedSlot = SearchSlot & { provider: SearchProvider };
type Booked = {
  what: string;
  provider: string;
  start: string;
  orgName: string;
  address: string;
  durationMinutes: number;
  /** Seña online: si hay, el turno queda retenido hasta `holdUntil` esperando el pago. */
  deposit?: { payUrl: string; amount: number; holdUntil: string } | null;
};

const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;
const ini = (name: string) => {
  const w = name.split(/\s+/).filter(Boolean);
  const pick = w.length > 1 ? [w[0], w[w.length - 1]] : w;
  return pick.map((x) => x[0]?.toUpperCase()).join("");
};
/** Lo que ve el paciente sobre su cobertura en este profesional; null = nada que decir. */
function coverageForPatient(c: CoverageCheck | null): { text: string; warn: boolean } | null {
  if (!c) return null;
  switch (c.status) {
    case "accepted":
      return { text: `Con tu ${c.coverage}${c.copay ? ` · copago ${ars(c.copay)}` : ""}`, warn: false };
    case "not_accepted":
      return { text: `Este consultorio no atiende ${c.coverage}: el turno es particular.`, warn: true };
    case "other_provider":
      return { text: `Con este profesional no se atiende ${c.insurerName}: el turno es particular.`, warn: true };
    default:
      return null;
  }
}

const lastVisitLabel = (d: string | null) => {
  if (!d) return "Todavía sin turnos";
  const p = dayParts(d);
  return `Último turno · ${p.n} ${p.mo}`;
};

/** Archivo .ics del turno, para agregarlo al calendario del celular. */
function downloadIcs(b: Booked) {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = (iso: string, plusMin = 0) => {
    const d = new Date(iso);
    d.setMinutes(d.getMinutes() + plusMin);
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
  };
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Klavdia//Turnos//ES",
    "BEGIN:VEVENT",
    `UID:${stamp(b.start)}-${b.provider.replace(/\W/g, "")}@klavdia`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(b.start)}`,
    `DTEND:${stamp(b.start, b.durationMinutes || 30)}`,
    `SUMMARY:${b.what} · ${b.provider}`,
    `LOCATION:${[b.orgName, b.address].filter(Boolean).join(" · ")}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "turno.ics";
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Reservar, guiado: consultorio (el último que usó el paciente) → práctica → profesional → día y horario.
 * El servidor decide qué se ve (política de cada consultorio y de cada profesional); esta pantalla solo
 * muestra lo que devuelve `/api/search/availability`, ya limitado al consultorio elegido.
 * Si el paciente no tiene consultorio (o quiere uno nuevo), lo busca en el directorio desde la hoja.
 */
export function ReservarTab({
  onBooked,
  onBack,
  onAskKlavdia,
}: {
  onBooked?: () => void;
  onBack?: () => void;
  /** «Otra…»: se lo pide a Klavdia por el chat (solo con el asistente prendido). */
  onAskKlavdia?: (text: string) => void;
}) {
  const [mine, setMine] = useState<MyOrg[] | null>(null);
  const [orgId, setOrgId] = useState("");
  const [practices, setPractices] = useState<string[]>([]);
  const [item, setItem] = useState("");
  const [providerId, setProviderId] = useState("");
  const [providers, setProviders] = useState<SearchProvider[]>([]);
  const [day, setDay] = useState("");
  const [slotId, setSlotId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [booking, setBooking] = useState(false);
  const [done, setDone] = useState<Booked | null>(null);
  const [sheet, setSheet] = useState<null | "mine" | "search">(null);

  async function loadOrg(id: string, practice: string) {
    setLoading(true);
    setError("");
    try {
      const q = new URLSearchParams({ organizationId: id });
      if (practice) q.set("item", practice);
      const r = await fetch(`/api/search/availability?${q.toString()}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) {
        setError(d.error ?? "No pude buscar horarios. Probá de nuevo.");
        setProviders([]);
        return;
      }
      const org = (d.results as SearchOrg[])[0];
      const list = org?.providers ?? [];
      setProviders(list);
      setSlotId("");
      if (!practice) {
        // Primera carga del consultorio: las prácticas salen de lo que ofrece y se arranca con la primera.
        const names = [...new Set(list.flatMap((p) => p.items.map((i) => i.name)))];
        setPractices(names);
        if (names[0]) {
          setItem(names[0]);
          await loadOrg(id, names[0]);
        }
      }
    } catch {
      setError("No pude buscar horarios. Revisá tu conexión.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/search/availability?mine=1", { cache: "no-store" });
        const d = await r.json();
        if (!alive) return;
        const list = (d.mine ?? []) as MyOrg[];
        // El más reciente primero; los que nunca usó, al final.
        list.sort((a, b) => (b.lastVisit ?? "").localeCompare(a.lastVisit ?? ""));
        setMine(list);
        const first = list.find((o) => o.bookable);
        if (first) {
          setOrgId(first.organizationId);
          await loadOrg(first.organizationId, "");
        } else {
          setLoading(false);
        }
      } catch {
        if (alive) {
          setError("No pude cargar tus consultorios. Revisá tu conexión.");
          setLoading(false);
        }
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const org = mine?.find((o) => o.organizationId === orgId) ?? null;
  const hasBookable = Boolean(mine?.some((o) => o.bookable));

  const chosenProviders = useMemo(
    () => (providerId ? providers.filter((p) => p.providerId === providerId) : providers),
    [providers, providerId],
  );
  const allSlots = useMemo<PickedSlot[]>(
    () =>
      chosenProviders
        .flatMap((p) => p.slots.map((s) => ({ ...s, provider: p })))
        .sort((a, b) => a.start.localeCompare(b.start)),
    [chosenProviders],
  );
  const days = useMemo(() => [...new Set(allSlots.map((s) => s.start.slice(0, 10)))].slice(0, 14), [allSlots]);
  const activeDay = days.includes(day) ? day : (days[0] ?? "");
  const times = useMemo(() => {
    // Con «Cualquiera», si dos profesionales tienen la misma hora se ofrece una sola vez.
    const seen = new Set<string>();
    return allSlots.filter((s) => {
      if (s.start.slice(0, 10) !== activeDay) return false;
      const k = hhmm(s.start);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [allSlots, activeDay]);
  // El horario lo elige el paciente: no se preselecciona ninguno.
  const picked = times.find((s) => s.slotId === slotId) ?? null;
  const pickedItem = picked ? (picked.provider.items.find((i) => i.name === item) ?? picked.provider.items[0]) : null;

  function selectOrg(o: MyOrg) {
    setSheet(null);
    setMine((cur) => (cur && !cur.some((x) => x.organizationId === o.organizationId) ? [o, ...cur] : cur));
    if (o.organizationId === orgId) return;
    setOrgId(o.organizationId);
    setItem("");
    setPractices([]);
    setProviders([]);
    setProviderId("");
    setDay("");
    setDone(null);
    void loadOrg(o.organizationId, "");
  }

  function selectPractice(name: string) {
    setItem(name);
    setProviderId("");
    setDay("");
    void loadOrg(orgId, name);
  }

  async function confirm() {
    if (!picked || !pickedItem || !org) return;
    setBooking(true);
    setError("");
    try {
      const r = await fetch("/api/appointments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slotId: picked.slotId,
          itemId: pickedItem.itemId,
          reason: pickedItem.name,
          organizationId: org.organizationId,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo reservar.");
        // El horario pudo haberse ocupado: se vuelve a buscar para mostrar lo vigente.
        if (r.status === 409) void loadOrg(orgId, item);
        return;
      }
      setDone({
        what: pickedItem.name,
        provider: d.appointment?.provider ?? picked.provider.name,
        start: d.appointment?.start ?? picked.start,
        orgName: org.name,
        address: [org.address, org.city].filter(Boolean).join(" · "),
        durationMinutes: pickedItem.durationMinutes ?? picked.durationMinutes,
        deposit: d.deposit?.payUrl ? { payUrl: d.deposit.payUrl, amount: d.deposit.amount, holdUntil: d.deposit.holdUntil } : null,
      });
      onBooked?.();
    } catch {
      setError("No se pudo reservar. Revisá tu conexión.");
    } finally {
      setBooking(false);
    }
  }

  // ---- Turno retenido: falta pagar la seña
  if (done?.deposit) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center gap-5 overflow-y-auto px-4 pb-4 pt-14 text-center">
        <div>
          <h1 className="font-display text-[24px] font-medium leading-tight tracking-[-.01em]">Falta la seña</h1>
          <p className="mt-1.5 text-[13.5px] text-neutral-400">
            {done.orgName} pide una seña de <span className="font-medium text-fg">{ars(done.deposit.amount)}</span> para confirmar el turno.
            Te lo guardamos hasta las {done.deposit.holdUntil.slice(11, 16)}; si no se paga, el horario se libera.
          </p>
        </div>
        <div className="flex w-full flex-col gap-1.5 rounded-lg bg-surface px-4 py-4 text-left shadow-sm">
          <span className="text-[16px] font-medium">
            {dayLabel(done.start)} · {hhmm(done.start)}
          </span>
          <span className="text-[13.5px] text-neutral-300">
            {done.provider} · {done.what}
          </span>
          <span className="text-[12.5px] text-neutral-400">{[done.orgName, done.address].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="mt-auto flex w-full flex-col gap-2.5">
          <a className={`${BTN_PRIMARY} flex h-11 items-center justify-center`} href={done.deposit.payUrl}>
            Pagar la seña con Mercado Pago
          </a>
          {onBack && (
            <button className={`${BTN_GHOST} h-11`} onClick={onBack}>
              Lo pago después (desde Mis turnos)
            </button>
          )}
        </div>
      </div>
    );
  }

  // ---- Turno reservado
  if (done) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center gap-5 overflow-y-auto px-4 pb-4 pt-14 text-center">
        <span className="cl-reveal flex h-16 w-16 items-center justify-center rounded-full border border-fg">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path className="cl-check" pathLength={1} d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <div>
          <h1 className="font-display text-[24px] font-medium leading-tight tracking-[-.01em]">Turno reservado</h1>
          <p className="mt-1.5 text-[13.5px] text-neutral-400">Te mandamos un recordatorio antes del turno.</p>
        </div>
        <div className="flex w-full flex-col gap-1.5 rounded-lg bg-surface px-4 py-4 text-left shadow-sm">
          <span className="text-[16px] font-medium">
            {dayLabel(done.start)} · {hhmm(done.start)}
          </span>
          <span className="text-[13.5px] text-neutral-300">
            {done.provider} · {done.what}
          </span>
          <span className="text-[12.5px] text-neutral-400">{[done.orgName, done.address].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="mt-auto flex w-full flex-col gap-2.5">
          {onBack && (
            <button className={`${BTN_PRIMARY} h-11`} onClick={onBack}>
              Ver mis turnos
            </button>
          )}
          <button className={`${BTN_GHOST} h-11`} onClick={() => downloadIcs(done)}>
            Agregar al calendario
          </button>
          <button
            className="p-1.5 text-[13px] text-neutral-400 transition-colors hover:text-fg"
            onClick={() => {
              setDone(null);
              setSlotId("");
              void loadOrg(orgId, item);
            }}
          >
            Reservar otro turno
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-4 pb-4 pt-5">
        <div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="mb-2.5 flex items-center gap-1.5 text-[13px] text-neutral-400 transition-colors hover:text-fg"
            >
              <span aria-hidden>←</span> Turnos
            </button>
          )}
          <h1 className="font-display text-[24px] font-medium leading-tight tracking-[-.01em]">Reservar un turno</h1>
          <p className="mt-1 text-[13.5px] text-neutral-400">Elegí dónde, qué y cuándo.</p>
        </div>

        {mine === null && !error && <Spinner />}

        {/* Sin consultorio propio con reserva online: se busca uno en el directorio. */}
        {mine !== null && !org && !loading && (
          <div className="flex flex-col gap-3 rounded-lg bg-surface px-4 py-4 shadow-sm">
            <p className="text-[14.5px] font-medium">
              {mine.length === 0 ? "Elegí dónde atenderte" : "Tus consultorios agendan por recepción"}
            </p>
            <p className="text-[13px] leading-normal text-neutral-400">
              {mine.length === 0
                ? "Buscá un consultorio por nombre, zona o especialidad y reservá ahí mismo."
                : "Podés llamarlos, o buscar otro consultorio que tome turnos online."}
            </p>
            <button className={`${BTN_PRIMARY} h-11`} onClick={() => setSheet("search")}>
              Buscar un consultorio
            </button>
          </div>
        )}

        {org && (
          <section className="cl-stagger">
            <span className={`${SECTION_TITLE} mb-2 block`}>Consultorio</span>
            <div className="flex items-center gap-3 rounded-lg bg-surface px-3.5 py-3 shadow-sm">
              <Avatar text={ini(org.name)} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14.5px] font-medium">{org.name}</div>
                <div className="truncate text-[12.5px] text-neutral-400">
                  {org.lastVisit
                    ? `Tu último turno fue el ${dayParts(org.lastVisit).n} ${dayParts(org.lastVisit).mo}`
                    : [org.address, org.city].filter(Boolean).join(" · ") || "Todavía sin turnos acá"}
                </div>
              </div>
              <button className={`${BTN_GHOST} h-8 px-3`} onClick={() => setSheet(hasBookable ? "mine" : "search")}>
                Cambiar
              </button>
            </div>
          </section>
        )}

        {error && (
          <p role="alert" className="text-[13px] text-red-500">
            {error}
          </p>
        )}

        {org && practices.length > 0 && (
          <section className="cl-stagger">
            <span className={`${SECTION_TITLE} mb-2 block`}>¿Qué necesitás?</span>
            <div className="flex flex-wrap gap-2">
              {practices.map((p) => (
                <button key={p} className={chipCls(p === item)} aria-pressed={p === item} onClick={() => selectPractice(p)}>
                  {p}
                </button>
              ))}
              {onAskKlavdia && (
                <button
                  className={chipCls(false)}
                  onClick={() =>
                    onAskKlavdia(`Necesito un turno en ${org.name} para algo que no está en la lista de prácticas.`)
                  }
                >
                  Otra…
                </button>
              )}
            </div>
          </section>
        )}

        {org && providers.length > 1 && (
          <section className="cl-stagger">
            <span className={`${SECTION_TITLE} mb-2 block`}>Profesional</span>
            <div className="flex flex-wrap gap-2">
              <button
                className={chipCls(providerId === "")}
                aria-pressed={providerId === ""}
                onClick={() => {
                  setProviderId("");
                  setSlotId("");
                }}
              >
                Cualquiera
              </button>
              {providers.map((p) => (
                <button
                  key={p.providerId}
                  className={chipCls(providerId === p.providerId)}
                  aria-pressed={providerId === p.providerId}
                  onClick={() => {
                    setProviderId(p.providerId);
                    setDay("");
                    setSlotId("");
                  }}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {org && providers.length === 1 && (
          <p className="-mt-1 text-[13px] text-neutral-400">
            Con {providers[0].name}
            {providers[0].specialty ? ` · ${providers[0].specialty}` : ""}
          </p>
        )}

        {org && !loading && days.length === 0 && !error && (
          <p className="text-[13.5px] leading-normal text-neutral-400">
            {practices.length === 0
              ? "Este consultorio no tiene horarios para reservar online ahora."
              : "No hay horarios libres para esto en las próximas semanas."}{" "}
            {onAskKlavdia ? "Pedíselo a Klavdia por el chat o llamá al consultorio." : "Llamá al consultorio para pedir tu turno."}
          </p>
        )}
        {org && !loading && days.length === 0 && !error && practices.length > 0 && (
          <WaitlistJoin organizationId={orgId} providerId={providerId || undefined} />
        )}

        {days.length > 0 && (
          <section className="cl-stagger">
            <span className={`${SECTION_TITLE} mb-2 block`}>Cuándo</span>
            <DayStrip
              days={days}
              active={activeDay}
              onPick={(d) => {
                setDay(d);
                setSlotId("");
              }}
            />
            <p className="mb-2 text-[12px] text-neutral-500">
              {dayLabel(activeDay)}
              {activeDay === days[0] ? " · primer día disponible" : ""}
            </p>
            <TimeChips slots={times} picked={picked?.slotId ?? ""} onPick={(s) => setSlotId(s.slotId)} />
          </section>
        )}

        {loading && mine !== null && <Spinner />}
      </div>

      {days.length > 0 && (
        <div
          className="mx-4 flex shrink-0 flex-col gap-2.5 border-t border-neutral-800 bg-bg pb-3 pt-3"
          role="region"
          aria-label="Confirmar reserva"
          aria-live="polite"
        >
          {picked && pickedItem ? (
            <div>
              <div className="text-[14.5px] font-medium">
                {dayLabel(picked.start)} · {hhmm(picked.start)}
              </div>
              <div className="text-[12.5px] text-neutral-400">
                {pickedItem.name} · {picked.provider.name} · <span className="tabular-nums">{ars(pickedItem.amount)}</span>
              </div>
              {(() => {
                const cov = coverageForPatient(picked.provider.coverage);
                return cov ? (
                  <div className={`text-[12.5px] ${cov.warn ? "text-neutral-200" : "text-neutral-400"}`}>{cov.text}</div>
                ) : null;
              })()}
            </div>
          ) : (
            <p className="text-[13px] text-neutral-400">Tocá un horario para reservarlo.</p>
          )}
          <button className={`${BTN_PRIMARY} h-11`} onClick={confirm} disabled={booking || !picked || !pickedItem}>
            {booking ? <Spinner /> : "Confirmar turno"}
          </button>
        </div>
      )}

      {sheet && mine && (
        <OrgSheet
          mine={mine}
          current={orgId}
          startInSearch={sheet === "search"}
          onPick={selectOrg}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

function Avatar({ text }: { text: string }) {
  return (
    <span
      aria-hidden
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[12px] text-neutral-300"
    >
      {text}
    </span>
  );
}

const ROW = "flex w-full items-center gap-3 border-b border-neutral-800 py-3 text-left disabled:opacity-50";

/**
 * Hoja para cambiar de consultorio: los recientes primero, buscador y «Ver todos» si son muchos.
 * «Buscar un consultorio nuevo» pasa al directorio (consultorios con reserva online abierta).
 */
function OrgSheet({
  mine,
  current,
  startInSearch,
  onPick,
  onClose,
}: {
  mine: MyOrg[];
  current: string;
  startInSearch?: boolean;
  onPick: (o: MyOrg) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState(Boolean(startInSearch));
  const [dir, setDir] = useState<DirOrg[] | null>(null);
  const [dirError, setDirError] = useState("");
  const term = q.trim().toLowerCase();

  // Directorio: se busca al escribir (con una pausa corta).
  useEffect(() => {
    if (!search) return;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search/availability?${new URLSearchParams({ directory: "1", q: q.trim() })}`, {
          cache: "no-store",
        });
        const d = await r.json();
        if (!alive) return;
        if (!r.ok) return setDirError(d.error ?? "No pude buscar consultorios.");
        setDirError("");
        setDir(d.directory ?? []);
      } catch {
        if (alive) setDirError("No pude buscar consultorios. Revisá tu conexión.");
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, search]);

  const filtered = term ? mine.filter((o) => o.name.toLowerCase().includes(term)) : mine;
  const shown = all || term ? filtered : filtered.slice(0, 3);

  if (search) {
    return (
      <Sheet title="Buscar consultorio" label="Buscar consultorio" onClose={onClose}>
        <input
          className={FIELD}
          value={q}
          autoFocus
          onChange={(e) => setQ(e.target.value)}
          placeholder="Nombre, zona o especialidad"
          aria-label="Buscar consultorio por nombre, zona o especialidad"
        />
        <span className={SECTION_TITLE}>Toman turnos online</span>
        <div className="border-t border-neutral-800">
          {dir === null && !dirError && (
            <div className="py-3">
              <Spinner />
            </div>
          )}
          {dir?.map((o) => (
            <button
              key={o.organizationId}
              className={ROW}
              onClick={() =>
                onPick({
                  organizationId: o.organizationId,
                  name: o.name,
                  address: o.address,
                  city: o.city,
                  bookable: true,
                  lastVisit: mine.find((m) => m.organizationId === o.organizationId)?.lastVisit ?? null,
                })
              }
            >
              <Avatar text={ini(o.name)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px]">{o.name}</span>
                <span className="block truncate text-[12.5px] text-neutral-400">
                  {[o.address, o.city].filter(Boolean).join(" · ")}
                </span>
                <span className="block truncate text-[12px] text-neutral-500">{o.specialties.join(" · ")}</span>
                {o.coverage?.status === "accepted" && (
                  <span className="block truncate text-[12px] text-neutral-400">Atiende {o.coverage.coverage}</span>
                )}
                {o.coverage?.status === "not_accepted" && (
                  <span className="block truncate text-[12px] text-neutral-500">No atiende {o.coverage.coverage}</span>
                )}
              </span>
              {o.mine && <span className="shrink-0 text-[11.5px] text-neutral-500">Tuyo</span>}
            </button>
          ))}
          {dir && dir.length === 0 && (
            <p className="py-3 text-[13px] text-neutral-400">
              {term ? "No encontré consultorios con eso." : "Todavía no hay consultorios con reserva online."}
            </p>
          )}
          {dirError && <p className="py-3 text-[13px] text-red-500">{dirError}</p>}
        </div>
        {mine.some((o) => o.bookable) && (
          <button
            className="text-center text-[13px] text-neutral-400 hover:text-fg"
            onClick={() => {
              setSearch(false);
              setQ("");
            }}
          >
            ← Volver a mis consultorios
          </button>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet title="Mis consultorios" label="Mis consultorios" onClose={onClose}>
      <input
        className={FIELD}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Buscar entre mis consultorios"
        aria-label="Buscar consultorio"
      />
      <span className={SECTION_TITLE}>{term ? "Resultados" : all ? "Todos" : "Recientes"}</span>
      <div className="border-t border-neutral-800">
        {shown.map((o) => {
          const on = o.organizationId === current;
          return (
            <button key={o.organizationId} disabled={!o.bookable} onClick={() => onPick(o)} className={ROW}>
              <Avatar text={ini(o.name)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px]">{o.name}</span>
                <span className="block text-[12.5px] text-neutral-400">
                  {o.bookable ? lastVisitLabel(o.lastVisit) : "Agenda por recepción"}
                </span>
              </span>
              {on ? (
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-fg text-[12px] text-bg">✓</span>
              ) : (
                <span className="h-5 w-5 shrink-0 rounded-full border border-neutral-700" />
              )}
            </button>
          );
        })}
        {shown.length === 0 && <p className="py-3 text-[13px] text-neutral-400">No encontré ese consultorio entre los tuyos.</p>}
      </div>
      {!all && !term && filtered.length > 3 && (
        <button className={`${BTN_GHOST} h-10 justify-between`} onClick={() => setAll(true)}>
          Ver todos ({filtered.length})<span aria-hidden>↓</span>
        </button>
      )}
      <p className="text-center text-[12.5px] text-neutral-400">
        ¿No está?{" "}
        <button
          className="text-fg underline"
          onClick={() => {
            setSearch(true);
            setQ("");
          }}
        >
          Buscar un consultorio nuevo
        </button>
      </p>
    </Sheet>
  );
}

/** Sin horarios: "avisame si se libera uno". Al cancelarse un turno, se le ofrece a la lista. */
function WaitlistJoin({ organizationId, providerId }: { organizationId: string; providerId?: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (msg) return <p className="text-[13.5px] text-neutral-300">{msg}</p>;
  return (
    <button
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await fetch("/api/waitlist", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ organizationId, providerId }),
          });
          const j = await r.json();
          setMsg(r.ok ? j.message : (j.error ?? "No se pudo."));
        } finally {
          setBusy(false);
        }
      }}
      className="h-11 rounded-md border border-neutral-800 px-4 text-[14px] text-neutral-200 hover:border-accent-700 light:rounded-full"
    >
      Avisame si se libera un turno
    </button>
  );
}
