"use client";

import { useEffect, useState } from "react";
import { BTN, BTN_DARK } from "./system-shared";
import { send } from "./precios-view";
import { BIG, Field, Row, Section, Segmented, Switch } from "./page-ui";
import { Pill } from "./ui";

// Consultorio → Cobros online: conectar la cuenta de Mercado Pago del consultorio (la plata va
// directo a esa cuenta) y decidir si los pacientes que reservan solos tienen que pagar una seña.

interface Settings {
  ok: boolean;
  error?: string;
  configured: boolean;
  connected: boolean;
  liveMode: boolean;
  connectedAt: string | null;
  canManage: boolean;
  deposit: { mode: "off" | "required"; type: "percent" | "fixed"; value: number };
}

export function CobrosOnlinePanel({ onDone }: { onDone: (msg: string) => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [mode, setMode] = useState<"off" | "required">("off");
  const [type, setType] = useState<"percent" | "fixed">("percent");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    const d = (await fetch("/api/payments/settings", { cache: "no-store" }).then((r) => r.json())) as Settings;
    setS(d);
    if (d.ok) {
      setMode(d.deposit.mode);
      setType(d.deposit.type);
      setValue(d.deposit.value ? String(d.deposit.value) : "");
    }
  }

  useEffect(() => {
    // Vuelta del OAuth de Mercado Pago: ?mp=conectado | ?mp=error&msg=…
    const q = new URLSearchParams(window.location.search);
    const mp = q.get("mp");
    if (mp) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNotice(mp === "conectado" ? { ok: true, text: "Listo: Mercado Pago quedó conectado." } : { ok: false, text: q.get("msg") ?? "No se pudo conectar Mercado Pago." });
      window.history.replaceState(null, "", window.location.pathname);
    }
    void load();
  }, []);

  if (!s) return <p className="py-4 text-[13px] text-neutral-500">Cargando…</p>;
  if (!s.ok) return <p className="py-4 text-[13px] text-neutral-400">{s.error ?? "No disponible."}</p>;

  async function saveDeposit() {
    setBusy(true);
    const r = await send("/api/payments/settings", "PATCH", { mode, type, value: Number(value || 0) });
    setBusy(false);
    setNotice(r.ok ? { ok: true, text: "Seña guardada." } : { ok: false, text: r.error ?? "No se pudo guardar." });
    if (r.ok) {
      onDone("Seña online actualizada.");
      void load();
    }
  }

  async function disconnect() {
    if (!confirm("¿Desconectar Mercado Pago? Los links pendientes dejan de poder cobrarse y la seña online se apaga.")) return;
    setBusy(true);
    if (s?.deposit.mode === "required") await send("/api/payments/settings", "PATCH", { mode: "off", type, value: Number(value || 0) });
    const r = await fetch("/api/payments/mercadopago", { method: "DELETE" }).then((x) => x.json());
    setBusy(false);
    setNotice(r.ok ? { ok: true, text: "Mercado Pago desconectado." } : { ok: false, text: r.error ?? "No se pudo desconectar." });
    void load();
  }

  const dirty = s.deposit.mode !== mode || s.deposit.type !== type || String(s.deposit.value || "") !== value;

  return (
    <>
      {notice && (
        <p role={notice.ok ? "status" : "alert"} className={`mt-3 rounded-md px-3 py-2 text-[13px] ${notice.ok ? "bg-accent-900 text-accent-200" : "border border-neutral-600"}`}>
          {notice.text}
        </p>
      )}
      <Section title="Mercado Pago" description="Para cobrar con link y pedir seña al reservar. La plata va directo a la cuenta del consultorio.">
        {!s.configured ? (
          <p className="text-[13px] text-neutral-400">Falta configurar Mercado Pago en el servidor (MP_CLIENT_ID, MP_CLIENT_SECRET y APP_URL).</p>
        ) : (
          <Row>
            <span className="min-w-0 flex-1">Cuenta del consultorio</span>
            <Pill className={s.connected ? "!border-accent !text-fg" : ""}>
              {!s.connected ? "Sin conectar" : s.liveMode ? "Conectado" : "Conectado (modo prueba)"}
            </Pill>
            {s.canManage &&
              (s.connected ? (
                <button className={BTN} disabled={busy} onClick={disconnect}>
                  Desconectar
                </button>
              ) : (
                <a className={`${BTN_DARK} px-3 py-1.5`} href="/api/payments/mercadopago/connect">
                  Conectar Mercado Pago
                </a>
              ))}
            {!s.connected && !s.canManage && <span className="basis-full text-[12.5px] text-neutral-500">Lo conecta un administrador.</span>}
          </Row>
        )}
      </Section>

      {s.connected && s.canManage && (
        <Section title="Seña al reservar" description="Se cobra online cuando el paciente saca turno solo.">
          <Row>
            <span className="min-w-0 flex-1">Pedir seña</span>
            <Switch label="Pedir seña" checked={mode === "required"} onChange={(on) => setMode(on ? "required" : "off")} />
          </Row>
          {mode === "required" && (
            <div className="flex flex-wrap items-end gap-3">
              <Segmented
                label="Tipo de seña"
                value={type}
                options={[
                  { value: "percent", label: "Porcentaje del precio" },
                  { value: "fixed", label: "Monto fijo" },
                ]}
                onChange={setType}
              />
              <div className="w-32">
                <Field label={type === "percent" ? "Porcentaje (%)" : "Monto ($)"} value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))} inputMode="numeric" />
              </div>
            </div>
          )}
          <p className="text-[12px] text-neutral-500">
            El turno queda guardado 20 minutos esperando el pago; si no paga, el horario se libera. Los turnos que da recepción no piden seña.
          </p>
          <button className={`${BTN_DARK} ${BIG} self-start`} disabled={busy || !dirty} onClick={saveDeposit}>
            Guardar
          </button>
        </Section>
      )}
    </>
  );
}
