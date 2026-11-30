"use client";

import { useCallback, useEffect, useState } from "react";
import { BTN_GHOST, BTN_PRIMARY, SECTION_TITLE, Spinner } from "./ui";

type SearchItem = { itemId: string; name: string; amount: number; durationMinutes: number | null };
type SearchSlot = { slotId: string; start: string; durationMinutes: number };
type SearchProvider = {
  providerId: string;
  name: string;
  specialty: string;
  items: SearchItem[];
  slots: SearchSlot[];
};
type SearchOrg = { organizationId: string; name: string; address: string; city: string; providers: SearchProvider[] };

type Choice = { org: SearchOrg; provider: SearchProvider; item: SearchItem; slot: SearchSlot };

const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;
const FIELD =
  "min-w-0 rounded-md border border-neutral-800 bg-surface px-3 py-2 text-[14px] text-fg transition-colors placeholder:text-neutral-500 focus:border-fg focus:outline-none light:rounded-full light:border-transparent light:bg-neutral-900 light:px-4";

/** Etiqueta corta del horario para las fichas: «Mar 1 · 10:00». */
function slotLabel(start: string): string {
  const d = new Date(start);
  const wd = d.toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "");
  const hm = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)} ${d.getDate()} · ${hm}`;
}

function when(start: string): string {
  return new Date(start).toLocaleString("es-AR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Reservar: el paciente busca una práctica o especialidad entre los consultorios que habilitaron la
 * reserva online y elige un horario. El servidor decide qué se ve (política de cada consultorio y de
 * cada profesional); esta pantalla solo muestra lo que devuelve `/api/search/availability`.
 */
export function ReservarTab({ onBooked }: { onBooked?: () => void }) {
  const [item, setItem] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [city, setCity] = useState("");
  const [date, setDate] = useState("");
  const [results, setResults] = useState<SearchOrg[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState<Choice | null>(null);
  const [booking, setBooking] = useState(false);
  const [done, setDone] = useState("");

  const search = useCallback(async () => {
    setLoading(true);
    setError("");
    setChoice(null);
    try {
      const q = new URLSearchParams();
      if (item.trim()) q.set("item", item.trim());
      if (specialty.trim()) q.set("specialty", specialty.trim());
      if (city.trim()) q.set("city", city.trim());
      if (date) q.set("date", date);
      const r = await fetch(`/api/search/availability?${q.toString()}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) {
        setError(d.error ?? "No pude buscar. Probá de nuevo.");
        setResults(null);
        return;
      }
      setResults(d.results as SearchOrg[]);
    } catch {
      setError("No pude buscar. Revisá tu conexión.");
    } finally {
      setLoading(false);
    }
  }, [item, specialty, city, date]);

  useEffect(() => {
    // Primera carga: qué hay disponible sin filtros.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function confirm() {
    if (!choice) return;
    setBooking(true);
    setError("");
    try {
      const r = await fetch("/api/appointments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slotId: choice.slot.slotId,
          itemId: choice.item.itemId,
          reason: choice.item.name,
          organizationId: choice.org.organizationId,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo reservar.");
        // El horario pudo haberse ocupado: se vuelve a buscar para mostrar lo vigente.
        if (r.status === 409) void search();
        return;
      }
      setDone(`Listo: ${choice.item.name} con ${d.appointment.provider}, ${when(d.appointment.start)}.`.replace(/\.\.$/, "."));
      setChoice(null);
      onBooked?.();
      void search();
    } finally {
      setBooking(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 pt-5">
      <div>
        <h1 className="font-display text-[24px] font-medium leading-tight tracking-[-.01em]">Reservar</h1>
        <p className="mt-1 text-[13.5px] text-neutral-400">Buscá una práctica y elegí un horario.</p>
      </div>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setDone("");
          void search();
        }}
      >
        <input
          className={FIELD}
          value={item}
          onChange={(e) => setItem(e.target.value)}
          placeholder="¿Qué necesitás? (consulta, ecografía…)"
          aria-label="Práctica"
        />
        <div className="grid grid-cols-2 gap-2">
          <input
            className={FIELD}
            value={specialty}
            onChange={(e) => setSpecialty(e.target.value)}
            placeholder="Especialidad"
            aria-label="Especialidad"
          />
          <input
            className={FIELD}
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="Localidad"
            aria-label="Localidad"
          />
        </div>
        <div className="flex gap-2">
          <input
            type="date"
            className={`${FIELD} flex-1`}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Fecha"
          />
          <button type="submit" className={`${BTN_PRIMARY} h-10 px-5`} disabled={loading}>
            {loading ? <Spinner /> : "Buscar"}
          </button>
        </div>
      </form>

      {done && (
        <p role="status" className="rounded-md border border-accent-700 px-3 py-2.5 text-[13.5px] text-fg">
          {done}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-red-500">
          {error}
        </p>
      )}

      {results !== null && results.length === 0 && !loading && (
        <p className="text-[13.5px] leading-normal text-neutral-400">
          No hay horarios para reservar online con esos filtros. Probá con otra fecha o quitá algún filtro. Si tu
          consultorio agenda por recepción, pedí tu turno por el chat o llamando.
        </p>
      )}

      {results?.map((org) => (
        <section key={org.organizationId} className="flex flex-col gap-3">
          <div>
            <h3 className="text-[15px] font-medium">{org.name}</h3>
            <p className="text-[12px] text-neutral-400">{[org.address, org.city].filter(Boolean).join(" · ")}</p>
          </div>
          {org.providers.map((p) => (
            <ProviderCard
              key={p.providerId}
              org={org}
              provider={p}
              choice={choice}
              onPick={(c) => {
                setDone("");
                setError("");
                setChoice(c);
              }}
            />
          ))}
        </section>
      ))}

      {choice && (
        <div
          className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t border-neutral-800 bg-bg px-4 py-3"
          role="region"
          aria-label="Confirmar reserva"
        >
          <p className="text-[13.5px]">
            <span className="font-medium">{choice.item.name}</span> con {choice.provider.name} ·{" "}
            {when(choice.slot.start)}
            {choice.item.durationMinutes ? ` · ${choice.item.durationMinutes} min` : ""} ·{" "}
            <span className="tabular-nums">{ars(choice.item.amount)}</span>
          </p>
          <div className="flex gap-2">
            <button className={`${BTN_PRIMARY} h-10 flex-1`} onClick={confirm} disabled={booking}>
              {booking ? <Spinner /> : "Confirmar turno"}
            </button>
            <button className={`${BTN_GHOST} h-10`} onClick={() => setChoice(null)} disabled={booking}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ProviderCard({
  org,
  provider,
  choice,
  onPick,
}: {
  org: SearchOrg;
  provider: SearchProvider;
  choice: Choice | null;
  onPick: (c: Choice) => void;
}) {
  const [itemId, setItemId] = useState(provider.items[0]?.itemId ?? "");
  const item = provider.items.find((i) => i.itemId === itemId) ?? provider.items[0];

  return (
    <div className="flex flex-col gap-2 rounded-lg bg-surface px-3.5 py-3 shadow-sm">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[14px] font-medium">{provider.name}</span>
        <span className={SECTION_TITLE}>{provider.specialty}</span>
      </div>
      {provider.items.length > 1 ? (
        <select
          className={`${FIELD} py-1.5 text-[13px]`}
          value={item.itemId}
          onChange={(e) => setItemId(e.target.value)}
          aria-label="Práctica"
        >
          {provider.items.map((i) => (
            <option key={i.itemId} value={i.itemId}>
              {i.name} · {i.durationMinutes ? `${i.durationMinutes} min · ` : ""}
              {ars(i.amount)}
            </option>
          ))}
        </select>
      ) : (
        <p className="text-[12.5px] text-neutral-400">
          {item.name} · {item.durationMinutes ? `${item.durationMinutes} min · ` : ""}
          {ars(item.amount)}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {provider.slots.map((s) => {
          const picked = choice?.slot.slotId === s.slotId;
          return (
            <button
              key={s.slotId}
              onClick={() => onPick({ org, provider, item, slot: s })}
              aria-pressed={picked}
              className={`h-9 rounded-pill border px-3 text-[12.5px] transition-colors ${
                picked
                  ? "border-accent bg-accent text-bg"
                  : "border-neutral-800 text-neutral-200 hover:bg-accent-900"
              }`}
            >
              {slotLabel(s.start)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
