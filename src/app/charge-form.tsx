"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { BTN, BTN_DARK, PatientPicker, type PatientHit } from "./system-shared";
import { ars, KIND_LABEL, parseArs, send, type CatalogRow, type CatalogResp } from "./catalog-view";

// Formulario de cobro: uno solo para cobrar un turno (con o sin seña previa), registrar una seña
// y cobrar algo sin turno (una práctica en el momento, una crema). Quien cobra define el importe
// final de cada renglón: el precio de lista es la sugerencia, no una obligación.

type Method = "efectivo" | "transferencia" | "tarjeta" | "mercadopago" | "otro";
const METHODS: { id: Method; label: string }[] = [
  { id: "efectivo", label: "Efectivo" },
  { id: "transferencia", label: "Transferencia" },
  { id: "tarjeta", label: "Tarjeta" },
  { id: "mercadopago", label: "Mercado Pago" },
  { id: "otro", label: "Otro" },
];
export const METHOD_LABEL: Record<string, string> = Object.fromEntries(METHODS.map((m) => [m.id, m.label]));

interface Line {
  key: number;
  itemId: string | null;
  name: string;
  quantity: string;
  amount: string;
  listPrice: number | null;
}

interface Balance {
  ok: boolean;
  error?: string;
  appointment: { id: string; start: string; reason: string; status: string };
  expected: number;
  deposits: number;
  paid: number;
  balance: number;
  suggested: { itemId: string | null; name: string; listPrice: number | null; amount: number };
}

const FIELD =
  "h-9 rounded-md border border-neutral-800 bg-transparent px-2.5 text-[13.5px] text-fg placeholder:text-neutral-600 focus:border-accent-700 focus:outline-none light:border-transparent light:bg-neutral-900";
let seq = 1;

export function ChargeDialog({
  appointmentId,
  who,
  kind = "cobro",
  complete = false,
  onClose,
  onDone,
}: {
  /** Turno a cobrar; sin él, cobro suelto (se elige paciente y profesional). */
  appointmentId?: string;
  /** Para el título: "Martina Ortiz · Dra. Paz". */
  who?: string;
  kind?: "cobro" | "seña";
  /** Cobrar desde "Atendido": además cierra la atención. */
  complete?: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [prices, setPrices] = useState<CatalogResp | null>(null);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [method, setMethod] = useState<Method | null>(null);
  const [note, setNote] = useState("");
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const [providerId, setProviderId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Mercado Pago conectado: se puede mandar un link en vez de cobrar en mostrador. */
  const [canLink, setCanLink] = useState(false);
  const [link, setLink] = useState<{ url: string; amount: number } | null>(null);

  useEffect(() => {
    fetch("/api/payments/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setCanLink(Boolean(d.ok && d.connected)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [p, b] = await Promise.all([
        fetch("/api/catalog", { cache: "no-store" }).then((r) => r.json() as Promise<CatalogResp>),
        appointmentId
          ? fetch(`/api/appointments/${appointmentId}/balance`, { cache: "no-store" }).then((r) => r.json() as Promise<Balance>)
          : Promise.resolve(null),
      ]);
      if (!alive) return;
      setPrices(p);
      if (b && !b.ok) return setError(b.error ?? "No se pudo cargar el turno.");
      setBalance(b);
      if (b) {
        const s = b.suggested;
        // Seña: misma práctica, el importe lo pone quien cobra. Cobro: la práctica por el saldo.
        setLines([{ key: seq++, itemId: s.itemId, name: s.name, quantity: "1", amount: kind === "seña" ? "" : String(s.amount), listPrice: s.listPrice }]);
      } else {
        setLines([{ key: seq++, itemId: null, name: "", quantity: "1", amount: "", listPrice: null }]);
      }
    })().catch(() => alive && setError("No se pudo cargar."));
    return () => {
      alive = false;
    };
  }, [appointmentId, kind]);

  const items = useMemo(() => (prices?.items ?? []).filter((i) => i.active), [prices]);
  const parsed = lines.map((l) => ({ ...l, q: Number(l.quantity), a: parseArs(l.amount) }));
  const lineError = (l: (typeof parsed)[number]) =>
    !l.itemId && !l.name.trim()
      ? "Elegí qué se cobra."
      : !Number.isInteger(l.q) || l.q < 1
        ? "Cantidad inválida."
        : l.amount.trim() === "" || Number.isNaN(l.a)
          ? "Poné el importe."
          : "";
  const total = parsed.reduce((n, l) => n + (Number.isNaN(l.a) ? 0 : l.a), 0);
  const valid = parsed.length > 0 && parsed.every((l) => !lineError(l)) && method !== null;

  function setLine(key: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function pickItem(key: number, value: string) {
    const cur = lines.find((l) => l.key === key);
    if (value === "__free__") return setLine(key, { itemId: null, name: "", listPrice: null });
    const it = items.find((i) => i.id === value);
    if (!it || !cur) return;
    const q = Math.max(1, Number(cur.quantity) || 1);
    setLine(key, { itemId: it.id, name: it.name, listPrice: it.amount, amount: String(it.amount * q) });
  }

  const payload = () => ({
    kind,
    appointmentId,
    patientId: appointmentId ? undefined : patient?.patientId,
    providerId: appointmentId ? undefined : providerId || undefined,
    lines: parsed.map((l) => ({
      itemId: l.itemId ?? undefined,
      name: l.itemId ? undefined : l.name,
      kind: l.itemId ? undefined : "otro",
      quantity: l.q,
      amount: l.a,
    })),
  });

  async function makeLink() {
    if (!parsed.every((l) => !lineError(l))) return;
    setBusy(true);
    setError("");
    const r = await send("/api/payments/links", "POST", payload());
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "No se pudo generar el link.");
    setLink({ url: r.payUrl as string, amount: r.amount as number });
  }

  async function submit() {
    if (!valid || !method) return;
    setBusy(true);
    setError("");
    const r = await send("/api/charges", "POST", {
      kind,
      appointmentId,
      patientId: appointmentId ? undefined : patient?.patientId,
      providerId: appointmentId ? undefined : providerId || undefined,
      method,
      note,
      complete,
      lines: parsed.map((l) => ({
        itemId: l.itemId ?? undefined,
        name: l.itemId ? undefined : l.name,
        kind: l.itemId ? undefined : "otro",
        quantity: l.q,
        amount: l.a,
      })),
    });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "No se pudo registrar el cobro.");
    onDone(
      `${kind === "seña" ? "Seña registrada" : "Cobrado"}: ${ars(r.total as number)} (${METHOD_LABEL[method]})${
        r.completed ? " · quedó atendido" : ""
      }.`,
    );
  }

  const title = kind === "seña" ? "Registrar seña" : complete ? "Atendido · cobrar" : "Cobrar";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[90dvh] w-full max-w-[560px] animate-cl-in flex-col gap-4 overflow-y-auto rounded-t-[18px] border border-neutral-800 bg-bg px-5 pb-6 pt-4 sm:rounded-[18px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <h2 className="font-display text-[20px] font-medium">{title}</h2>
            {who && <span className="truncate text-[13px] text-neutral-400">{who}</span>}
          </div>
          <button className="shrink-0 text-[13px] text-neutral-400 hover:text-fg" onClick={onClose}>
            Cerrar
          </button>
        </div>

        {link ? (
          <LinkResult link={link} who={who} kind={kind} onDone={() => onDone(`Link de pago por ${ars(link.amount)} generado: queda pendiente en Caja hasta que lo paguen.`)} />
        ) : !prices ? (
          <p className="text-[13px] text-neutral-500">{error || "Cargando…"}</p>
        ) : (
          <>
            {balance && (balance.deposits > 0 || balance.paid > 0 || balance.expected > 0) && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-surface px-3.5 py-2.5 text-[13px] text-neutral-300">
                <span>Precio del turno: {ars(balance.expected)}</span>
                {balance.deposits > 0 && <span>Seña: −{ars(balance.deposits)}</span>}
                {balance.paid > 0 && <span>Ya cobrado: −{ars(balance.paid)}</span>}
                {kind === "cobro" && <span className="font-medium text-fg">Saldo: {ars(balance.balance)}</span>}
              </div>
            )}

            {!appointmentId && (
              <div className="flex flex-col gap-2">
                <PatientPicker selected={patient} onSelect={setPatient} />
                <select value={providerId} onChange={(e) => setProviderId(e.target.value)} className={FIELD}>
                  <option value="">Profesional (opcional, ej. una venta de mostrador)</option>
                  {prices.providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Qué se cobra</span>
              {parsed.map((l) => (
                <LineRow
                  key={l.key}
                  line={l}
                  items={items}
                  canRemove={lines.length > 1}
                  error={l.amount !== "" || l.name || l.itemId ? lineError(l) : ""}
                  onPick={(v) => pickItem(l.key, v)}
                  onChange={(patch) => setLine(l.key, patch)}
                  onRemove={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                />
              ))}
              {kind === "cobro" && (
                <button
                  className="self-start text-[13px] text-neutral-400 underline-offset-2 hover:text-fg hover:underline"
                  onClick={() => setLines((ls) => [...ls, { key: seq++, itemId: null, name: "", quantity: "1", amount: "", listPrice: null }])}
                >
                  + Agregar otra cosa (práctica, producto)
                </button>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Medio de pago</span>
              <div className="flex flex-wrap gap-1.5">
                {METHODS.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setMethod(m.id)}
                    aria-pressed={method === m.id}
                    className={`h-9 rounded-full border px-3.5 text-[13px] transition-colors ${
                      method === m.id ? "border-fg bg-fg text-bg" : "border-neutral-800 text-neutral-300 hover:border-neutral-600"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Nota (opcional, ej. sin cargo: familiar del dueño)" className={FIELD} />

            <div className="flex items-center justify-between gap-3 border-t border-neutral-800 pt-4">
              <span className="text-[13px] text-neutral-400">
                Total <span className="ml-1 text-[22px] font-medium tabular-nums text-fg">{ars(total)}</span>
              </span>
              <div className="flex gap-2">
                <button className={BTN} onClick={onClose} disabled={busy}>
                  Cancelar
                </button>
                <button className={`${BTN_DARK} h-9 px-4 text-[13.5px]`} disabled={busy || !valid} onClick={submit}>
                  {busy ? "Guardando…" : kind === "seña" ? "Registrar seña" : complete ? "Cobrar y cerrar" : "Cobrar"}
                </button>
              </div>
            </div>
            {canLink && !complete && (
              <button
                className="-mt-1 self-end text-[13px] text-neutral-400 underline-offset-2 hover:text-fg hover:underline disabled:opacity-40"
                disabled={busy || total <= 0 || !parsed.every((l) => !lineError(l))}
                onClick={makeLink}
              >
                No paga ahora: mandar link de Mercado Pago
              </button>
            )}
            {!method && parsed.every((l) => !lineError(l)) && <p className="-mt-2 text-right text-[12px] text-neutral-500">Elegí el medio de pago.</p>}
            {error && (
              <p role="alert" className="rounded-md border border-neutral-600 px-3 py-2 text-[13px]">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

function LineRow({
  line,
  items,
  canRemove,
  error,
  onPick,
  onChange,
  onRemove,
}: {
  line: Line;
  items: CatalogRow[];
  canRemove: boolean;
  error: string;
  onPick: (value: string) => void;
  onChange: (patch: Partial<Line>) => void;
  onRemove: () => void;
}) {
  const q = Number(line.quantity) || 1;
  const a = parseArs(line.amount);
  const differs = line.listPrice !== null && !Number.isNaN(a) && line.amount !== "" && a !== line.listPrice * q;
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-neutral-800 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <select value={line.itemId ?? "__free__"} onChange={(e) => onPick(e.target.value)} className={`${FIELD} min-w-0 flex-1`} aria-label="Qué se cobra">
          <option value="__free__">Otra cosa (escribir)</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name} · {KIND_LABEL[i.kind]}
              {i.providerName ? ` · ${i.providerName}` : ""} · {ars(i.amount)}
            </option>
          ))}
        </select>
        <input
          value={line.quantity}
          onChange={(e) => {
            const nq = Number(e.target.value);
            onChange(
              line.listPrice !== null && Number.isInteger(nq) && nq > 0 && (line.amount === "" || parseArs(line.amount) === line.listPrice * q)
                ? { quantity: e.target.value, amount: String(line.listPrice * nq) }
                : { quantity: e.target.value },
            );
          }}
          inputMode="numeric"
          aria-label="Cantidad"
          className={`${FIELD} w-14 text-center`}
        />
        <span className="flex items-center gap-1">
          <span className="text-[13px] text-neutral-500">$</span>
          <input
            value={line.amount}
            onChange={(e) => onChange({ amount: e.target.value })}
            inputMode="numeric"
            placeholder="Importe"
            aria-label="Importe final"
            className={`${FIELD} w-28 text-right tabular-nums`}
          />
        </span>
        {canRemove && (
          <button className="px-1 text-[12.5px] text-neutral-500 hover:text-fg" onClick={onRemove} aria-label="Quitar renglón">
            quitar
          </button>
        )}
      </div>
      {!line.itemId && (
        <input value={line.name} onChange={(e) => onChange({ name: e.target.value })} placeholder="¿Qué se cobra? (ej. curación)" className={FIELD} />
      )}
      {differs && (
        <span className="text-[12px] text-neutral-500">
          Precio de lista {ars(line.listPrice! * q)} · se cobra {ars(a)}
          {a === 0 ? " (sin cargo)" : ""}
        </span>
      )}
      {error && <span className="text-[12px] text-fg">{error}</span>}
    </div>
  );
}

/** El link generado: copiar o mandar por WhatsApp. Se cobra solo cuando Mercado Pago avisa el pago. */
function LinkResult({ link, who, kind, onDone }: { link: { url: string; amount: number }; who?: string; kind: "cobro" | "seña"; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = `${kind === "seña" ? "Para confirmar tu turno, pagá la seña" : "Te dejamos el link para pagar"} de ${ars(link.amount)}: ${link.url}`;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-display text-[18px] font-medium">Link listo</h3>
        <p className="text-[13.5px] text-neutral-400">
          {who ? `${who.split(" · ")[0]} lo puede pagar` : "Se puede pagar"} desde su celular, sin ingresar.
        </p>
      </div>
      <p className="text-[13.5px] text-neutral-300">
        Link de pago · <span className="font-medium text-fg">{ars(link.amount)}</span>
        <span className="block text-[12.5px] text-neutral-500">Vence en 72 horas · Mercado Pago</span>
      </p>
      <input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} className={`${FIELD} w-full text-[12.5px]`} />
      <div className="flex flex-wrap gap-2">
        <button
          className={BTN}
          onClick={async () => {
            await navigator.clipboard.writeText(link.url).catch(() => {});
            setCopied(true);
          }}
        >
          {copied ? "Copiado" : "Copiar link"}
        </button>
        <a className={BTN} href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
          Enviar por WhatsApp
        </a>
        <span className="flex-1" />
        <button className={BTN_DARK} onClick={onDone}>
          Listo
        </button>
      </div>
      <p className="text-[12.5px] text-neutral-500">
        {who ? `Cuando ${who.split(" · ")[0].split(" ")[0]} pague` : "Cuando se pague"}, el cobro se registra solo. Mientras tanto aparece en «Links pendientes».
      </p>
    </div>
  );
}
