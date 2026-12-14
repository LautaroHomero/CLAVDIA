import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { api } from "../../api";
import { dayShort, hm } from "../../format";
import type { OpenSlot, PendingDeposit } from "../../types";
import { Button, Card, Chips, ErrorText, Loading, Pill, Row, T, useAsync, useTheme } from "../../ui";

/*
 * Acciones del paciente sobre sus turnos. Los mismos endpoints que la PWA (patient-app.tsx):
 * toda la política (quién puede cancelar o mover, con cuánta anticipación) la decide el servidor.
 */

/** Abre un link del backend (pago, link de un toque) en el navegador del teléfono. */
export async function openExternal(url: string): Promise<void> {
  if (!(await Linking.canOpenURL(url))) throw new Error("No pude abrir el link.");
  await Linking.openURL(url);
}

/** Día del turno: "Estoy en camino" y cancelar. */
export function DayActions({
  appointmentId,
  onTheWay,
  arrived,
  canCancel,
  onChanged,
}: {
  appointmentId: string;
  onTheWay: boolean;
  arrived: boolean;
  canCancel: boolean;
  onChanged: () => void;
}) {
  const [sent, setSent] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const [cancelled, setCancelled] = useState<"done" | "requested" | null>(null);
  const announced = onTheWay || sent;

  const onWay = useAsync(async () => {
    await api(`/api/appointments/${appointmentId}/on-the-way`, { method: "POST" });
    setSent(true);
  });
  const cancel = useAsync(async () => {
    const r = await api<{ pending?: boolean; message?: string }>(`/api/appointments/${appointmentId}`, { method: "DELETE" });
    setConfirming(false);
    setCancelled(r.pending ? "requested" : "done");
    setMessage(r.message ?? "Cancelaste el turno. Gracias por avisar.");
    onChanged();
  });

  if (cancelled === "done") return <T v="small" muted>{message}</T>;
  return (
    <View style={{ gap: 8, marginTop: 4 }}>
      {confirming ? (
        <>
          <T v="small">¿Cancelar el turno de hoy?</T>
          <Row>
            <Button title="Volver" kind="ghost" onPress={() => setConfirming(false)} style={{ flex: 1, height: 44 }} />
            <Button title="Sí, cancelar" kind="danger" loading={cancel.busy} onPress={() => void cancel.run()} style={{ flex: 1, height: 44 }} />
          </Row>
        </>
      ) : (
        <Row>
          {!arrived && (
            <Button
              title={announced ? "Avisaste que vas" : "Estoy en camino"}
              disabled={announced}
              loading={onWay.busy}
              onPress={() => void onWay.run()}
              style={{ flex: 1, height: 44 }}
            />
          )}
          {canCancel && (
            <Button
              title="Cancelar turno"
              kind="ghost"
              disabled={cancelled === "requested"}
              onPress={() => setConfirming(true)}
              style={{ flex: 1, height: 44 }}
            />
          )}
        </Row>
      )}
      {!!message && <T v="small" muted>{message}</T>}
      {!!(onWay.error || cancel.error) && <ErrorText>{onWay.error || cancel.error}</ErrorText>}
    </View>
  );
}

/** Ya pasó la hora: "Sí, ya me atendieron" / "No pude ir". */
export function CloseVisit({ appointmentId, onChanged }: { appointmentId: string; onChanged: () => void }) {
  const [done, setDone] = useState(false);
  const close = useAsync(async (outcome: "completed" | "no-show") => {
    await api(`/api/appointments/${appointmentId}/close`, { method: "POST", body: { outcome } });
    setDone(true);
    onChanged();
  });
  if (done) return <T v="small" muted>¡Gracias! Le avisamos al consultorio.</T>;
  return (
    <View style={{ gap: 8, marginTop: 4 }}>
      <T v="small" muted>
        ¿Ya te atendieron?
      </T>
      <Row>
        <Button title="Sí, ya me atendieron" loading={close.busy} onPress={() => void close.run("completed")} style={{ flex: 1, height: 44 }} />
        <Button title="No pude ir" kind="ghost" disabled={close.busy} onPress={() => void close.run("no-show")} style={{ flex: 1, height: 44 }} />
      </Row>
      {!!close.error && <ErrorText>{close.error}</ErrorText>}
    </View>
  );
}

/** "Avisame si se libera algo antes": con un turno, lo adelanta; sin turno, anota en la lista de espera. */
export function WaitlistButton({
  organizationId,
  appointmentId,
  providerId,
  label = "Avisame si se libera un turno antes",
}: {
  organizationId: string;
  appointmentId?: string;
  providerId?: string;
  label?: string;
}) {
  const [msg, setMsg] = useState("");
  const join = useAsync(async () => {
    const r = await api<{ message?: string }>("/api/waitlist", { method: "POST", body: { organizationId, appointmentId, providerId } });
    setMsg(r.message ?? "Listo: te avisamos si se libera un horario.");
  });
  if (msg) return <T v="small" muted>{msg}</T>;
  return (
    <View style={{ gap: 6 }}>
      <Button title={label} kind="ghost" loading={join.busy} onPress={() => void join.run()} />
      {!!join.error && <ErrorText>{join.error}</ErrorText>}
    </View>
  );
}

/** Turno retenido esperando la seña: se paga en Mercado Pago (el link lo arma el servidor). */
export function DepositCard({ p }: { p: PendingDeposit }) {
  const pay = useAsync(async () => {
    const d = await api<{ payUrl: string }>(`/api/appointments/${p.appointmentId}/deposit`);
    await openExternal(d.payUrl);
  });
  return (
    <Card>
      <Row style={{ justifyContent: "space-between" }}>
        <T v="small" muted>
          Falta la seña
        </T>
        <Pill tone="warn">Hasta las {hm(p.holdUntil)}</Pill>
      </Row>
      <T v="h2">
        {p.reason} · {dayShort(p.start)} {hm(p.start)} h
      </T>
      <T v="small" muted>
        Pagala antes de las {hm(p.holdUntil)} o el horario se libera.
      </T>
      <Button title="Pagar con Mercado Pago" loading={pay.busy} onPress={() => void pay.run()} />
      {!!pay.error && <ErrorText>{pay.error}</ErrorText>}
    </Card>
  );
}

/** Elegir un horario libre del mismo profesional (para reprogramar). */
export function SlotPicker({
  organizationId,
  providerId,
  busy,
  onPick,
}: {
  organizationId: string;
  providerId: string;
  busy: boolean;
  onPick: (slot: OpenSlot) => void;
}) {
  const t = useTheme();
  const [slots, setSlots] = useState<OpenSlot[] | null>(null);
  const [error, setError] = useState("");
  const [day, setDay] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const q = new URLSearchParams({ organizationId, providerId });
    api<{ slots: OpenSlot[]; message?: string }>(`/api/slots?${q.toString()}`)
      .then((r) => {
        if (!alive) return;
        setSlots(r.slots ?? []);
        if (r.message && !(r.slots ?? []).length) setError(r.message);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [organizationId, providerId]);

  const days = useMemo(() => [...new Set((slots ?? []).map((s) => s.start.slice(0, 10)))].slice(0, 14), [slots]);
  const active = day && days.includes(day) ? day : (days[0] ?? null);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!slots) return <Loading />;
  if (slots.length === 0) return <T v="small" muted>No hay otros horarios libres con este profesional por ahora.</T>;
  return (
    <View style={{ gap: 10 }}>
      <Chips value={active} onChange={setDay} options={days.map((d) => ({ value: d, label: dayShort(`${d}T12:00`) }))} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {slots
          .filter((s) => s.start.slice(0, 10) === active)
          .map((s) => (
            <Pressable
              key={s.slotId}
              disabled={busy}
              onPress={() => onPick(s)}
              style={({ pressed }) => ({
                minWidth: 72,
                height: 40,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: t.border,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed || busy ? 0.6 : 1,
              })}
            >
              <Text style={{ color: t.fg, fontSize: 15, fontVariant: ["tabular-nums"] }}>{hm(s.start)}</Text>
            </Pressable>
          ))}
      </View>
    </View>
  );
}
