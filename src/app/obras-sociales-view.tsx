"use client";

import { useCallback, useEffect, useState } from "react";
import { chipCls } from "./booking-ui";
import { INSURER_LIST, InsurerDatalist, reloadInsurers } from "./insurer-datalist";
import { BIG, Field, Row, Section } from "./page-ui";
import { send } from "./catalog-view";
import { BTN, BTN_DARK } from "./system-shared";

type Accepted = {
  insurerId: string;
  name: string;
  kind: "obra_social" | "prepaga";
  providerIds: string[];
  copay: number | null;
  notes: string;
};
type Usage = { insurerId: string | null; name: string; patients: number; accepted: boolean };
type Data = { accepted: Accepted[]; usage: Usage[]; canEdit: boolean; providers: { id: string; name: string }[] };

const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;

/**
 * Con qué obras sociales y prepagas atiende el consultorio (lo decide cada consultorio), y de cuáles
 * vienen sus pacientes. Recepción lo ve al dar un turno y el paciente al reservar online.
 */
export function ObrasSocialesTab({ onDone }: { onDone: (msg: string) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await (await fetch("/api/organizations/insurers", { cache: "no-store" })).json();
      if (d.ok) setData(d as Data);
      else setError(d.error ?? "No pude cargar las obras sociales.");
    } catch {
      setError("No pude cargar las obras sociales. Revisá la conexión.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function add(body: { name?: string; insurerId?: string }, label: string) {
    setBusy(true);
    setError("");
    const r = await send("/api/organizations/insurers", "POST", body);
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "No se pudo agregar.");
    setAdding("");
    if (r.created) void reloadInsurers();
    onDone(`Listo: el consultorio atiende ${label}.`);
    await load();
  }

  async function remove(a: Accepted) {
    setBusy(true);
    setError("");
    try {
      const d = await (await fetch(`/api/organizations/insurers/${encodeURIComponent(a.insurerId)}`, { method: "DELETE" })).json();
      if (!d.ok) return setError(d.error ?? "No se pudo quitar.");
      onDone(`Quité ${a.name}. Sus pacientes no cambian; al dar turno se va a avisar que sería particular.`);
      await load();
    } catch {
      setError("No se pudo quitar. Revisá la conexión.");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <p className="py-4 text-[13px] text-neutral-500">{error || "Cargando…"}</p>;
  const providerName = new Map(data.providers.map((p) => [p.id, p.name]));
  const missing = data.usage.filter((u) => !u.accepted);

  return (
    <>
      <InsurerDatalist />
      <Section
        title="Con cuáles atienden"
        description="Lo decide el consultorio. Recepción lo ve al dar un turno y los pacientes al reservar online. Sin ninguna cargada, no se avisa nada."
      >
        {data.accepted.length === 0 && (
          <p className="text-[13px] text-neutral-500">Todavía no cargaste ninguna. Todo se toma como particular o sin revisar.</p>
        )}
        <div>
          {data.accepted.map((a) =>
            editing === a.insurerId ? (
              <EditRow
                key={a.insurerId}
                a={a}
                providers={data.providers}
                onCancel={() => setEditing(null)}
                onSaved={async (msg) => {
                  setEditing(null);
                  onDone(msg);
                  await load();
                }}
              />
            ) : (
              <Row key={a.insurerId}>
                <span className="min-w-0 flex-1">
                  {a.name}
                  <span className="block text-[12.5px] text-neutral-500">
                    {[
                      a.providerIds.length === 0
                        ? "Todos los profesionales"
                        : a.providerIds.map((id) => providerName.get(id) ?? "Profesional dado de baja").join(", "),
                      a.copay ? `copago ${ars(a.copay)}` : "",
                      a.notes,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {data.canEdit && (
                  <>
                    <button type="button" className={BTN} disabled={busy} onClick={() => setEditing(a.insurerId)}>
                      Editar
                    </button>
                    <button type="button" className={BTN} disabled={busy} onClick={() => void remove(a)}>
                      Quitar
                    </button>
                  </>
                )}
              </Row>
            ),
          )}
        </div>
        {data.canEdit ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (adding.trim()) void add({ name: adding.trim() }, adding.trim());
            }}
          >
            <div className="min-w-[220px] flex-1">
              <Field
                label="Agregar obra social o prepaga"
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
                list={INSURER_LIST}
                placeholder="Ej.: OSDE, PAMI, Swiss Medical"
              />
            </div>
            <button type="submit" className={`${BTN_DARK} ${BIG}`} disabled={busy || adding.trim().length < 2}>
              Agregar
            </button>
          </form>
        ) : (
          <p className="text-[12.5px] text-neutral-500">Solo quien puede editar el catálogo de prácticas y productos edita esta lista.</p>
        )}
        {error && (
          <p role="alert" className="text-[12.5px] text-neutral-200">
            {error}
          </p>
        )}
      </Section>

      <Section
        title="Tus pacientes"
        description="De qué obra social o prepaga vienen los pacientes del consultorio, para decidir con cuáles conviene trabajar."
      >
        {data.usage.length === 0 ? (
          <p className="text-[13px] text-neutral-500">Todavía no hay pacientes con obra social cargada.</p>
        ) : (
          <div>
            {data.usage.map((u) => (
              <Row key={`${u.insurerId ?? ""}-${u.name}`}>
                <span className="min-w-0 flex-1">
                  {u.name}
                  <span className="block text-[12.5px] text-neutral-500">
                    {u.patients} {u.patients === 1 ? "paciente" : "pacientes"}
                    {data.accepted.length > 0 ? (u.accepted ? " · la atienden" : " · no está en la lista") : ""}
                  </span>
                </span>
                {data.canEdit && !u.accepted && (
                  <button
                    type="button"
                    className={BTN}
                    disabled={busy}
                    onClick={() => void add(u.insurerId ? { insurerId: u.insurerId } : { name: u.name }, u.name)}
                  >
                    Atenderla
                  </button>
                )}
              </Row>
            ))}
          </div>
        )}
        {missing.length > 0 && data.accepted.length > 0 && (
          <p className="text-[12.5px] text-neutral-500">
            {missing.reduce((n, u) => n + u.patients, 0)} pacientes tienen una cobertura que hoy no está en la lista.
          </p>
        )}
      </Section>
    </>
  );
}

function EditRow({
  a,
  providers,
  onCancel,
  onSaved,
}: {
  a: Accepted;
  providers: { id: string; name: string }[];
  onCancel: () => void;
  onSaved: (msg: string) => void;
}) {
  const [providerIds, setProviderIds] = useState<string[]>(a.providerIds);
  const [copay, setCopay] = useState(a.copay ? String(a.copay) : "");
  const [notes, setNotes] = useState(a.notes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = (id: string) => setProviderIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));

  return (
    <form
      className="flex flex-col gap-3 border-b border-neutral-800 py-3 last:border-b-0"
      onSubmit={async (e) => {
        e.preventDefault();
        const amount = copay.replace(/\D/g, "");
        setBusy(true);
        setError("");
        const r = await send(`/api/organizations/insurers/${encodeURIComponent(a.insurerId)}`, "PATCH", {
          providerIds,
          copay: amount ? Number(amount) : null,
          notes,
        });
        setBusy(false);
        if (!r.ok) return setError(r.error ?? "No se pudo guardar.");
        onSaved(`Guardé ${a.name}.`);
      }}
    >
      <p className="text-[14px] font-medium">{a.name}</p>
      {providers.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-neutral-500">Con qué profesionales</span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={chipCls(providerIds.length === 0)} aria-pressed={providerIds.length === 0} onClick={() => setProviderIds([])}>
              Todos
            </button>
            {providers.map((p) => (
              <button key={p.id} type="button" className={chipCls(providerIds.includes(p.id))} aria-pressed={providerIds.includes(p.id)} onClick={() => toggle(p.id)}>
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
        <Field label="Copago (opcional)" value={copay} onChange={(e) => setCopay(e.target.value)} inputMode="numeric" placeholder="$0" />
        <Field label="Nota para recepción (opcional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} placeholder="Ej.: pedir orden y credencial" />
      </div>
      {error && (
        <p role="alert" className="text-[12.5px] text-neutral-200">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={`${BTN_DARK} ${BIG}`} disabled={busy}>
          Guardar
        </button>
        <button type="button" className={`${BTN} ${BIG}`} onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
