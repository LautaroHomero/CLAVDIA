import { useState } from "react";
import { View } from "react-native";
import { api } from "../../api";
import { dayLong, dayShort, hm, ymd } from "../../format";
import type { OpenSlot, PatientCalItem, PatientSystem } from "../../types";
import { Button, Card, Empty, ErrorText, Loading, Pill, Row, Screen, Section, T, useAsync } from "../../ui";
import { useFetch } from "../../use-fetch";
import { SlotPicker } from "./actions";

const PAST_STATUS: Record<string, string> = { completed: "Atendido", "no-show": "No asististe" };

/**
 * Mis turnos: próximos con cancelar / reprogramar según la política del profesional (las banderas
 * `manage` las calcula el servidor, igual que en la PWA), pedidos de cambio en revisión y los
 * últimos turnos cerrados.
 */
export function Turnos({ onBook, onChanged }: { onBook: () => void; onChanged: () => void }) {
  const { data, error, reload } = useFetch<PatientSystem>("/api/system");
  const today = ymd(new Date());
  const days = data?.calendar.days ?? [];
  const upcoming = days.filter((d) => d.date >= today);
  const past = days
    .filter((d) => d.date < today)
    .flatMap((d) => d.items.map((it) => ({ ...it, date: d.date })))
    .reverse();
  const changed = () => {
    void reload();
    onChanged();
  };

  return (
    <Screen onRefresh={reload}>
      <T v="title">Mis turnos</T>
      <Button title="Sacar un turno" onPress={onBook} />
      {!!error && !data && <ErrorText>{error}</ErrorText>}
      {!data && !error && <Loading />}
      {data && data.changeRequests.length > 0 && (
        <Section title="Pedidos en revisión">
          {data.changeRequests.map((r) => (
            <Card key={r.id}>
              <T v="small">
                {r.kind === "cancel" ? "Cancelar" : "Cambiar"} el turno
                {r.currentStart ? ` del ${dayShort(r.currentStart)} a las ${hm(r.currentStart)}` : ""} con {r.providerName}
              </T>
              <T v="small" muted>
                Lo tiene que aprobar el consultorio. Te avisamos cuando responda.
              </T>
            </Card>
          ))}
        </Section>
      )}
      {data && upcoming.length === 0 && <Empty>No tenés turnos próximos.</Empty>}
      {upcoming.map((d) => (
        <Section key={d.date} title={dayLong(`${d.date}T12:00`)}>
          {d.items.map((it) => (
            <TurnoCard key={it.appointmentId} item={it} onChanged={changed} />
          ))}
        </Section>
      ))}
      {past.length > 0 && (
        <Section title="Anteriores">
          {past.map((it) => (
            <Card key={it.appointmentId}>
              <Row style={{ justifyContent: "space-between" }}>
                <T v="body">
                  {dayShort(`${it.date}T12:00`)} · {it.time} h
                </T>
                <Pill tone="muted">{PAST_STATUS[it.status] ?? it.status}</Pill>
              </Row>
              <T v="small" muted>
                {[it.who, it.reason].filter(Boolean).join(" · ")}
              </T>
            </Card>
          ))}
        </Section>
      )}
    </Screen>
  );
}

function TurnoCard({ item, onChanged }: { item: PatientCalItem; onChanged: () => void }) {
  const [mode, setMode] = useState<"idle" | "cancel" | "move">("idle");
  const [msg, setMsg] = useState("");
  const m = item.manage;
  const active = item.status === "scheduled";

  const cancel = useAsync(async () => {
    const r = await api<{ pending?: boolean; message?: string }>(`/api/appointments/${item.appointmentId}`, { method: "DELETE" });
    setMode("idle");
    if (r.pending) setMsg(r.message ?? "Tu pedido quedó en revisión.");
    onChanged();
  });
  const move = useAsync(async (slot: OpenSlot) => {
    const r = await api<{ pending?: boolean; message?: string }>(`/api/appointments/${item.appointmentId}`, {
      method: "PATCH",
      body: { newSlotId: slot.slotId },
    });
    setMode("idle");
    setMsg(r.pending ? (r.message ?? "Tu pedido quedó en revisión.") : `Listo: tu turno pasó al ${dayShort(slot.start)} a las ${hm(slot.start)}.`);
    onChanged();
  });

  return (
    <Card>
      <Row style={{ justifyContent: "space-between" }}>
        <T v="h2">{item.time} h</T>
        {item.status === "in-progress" && <Pill>En atención</Pill>}
      </Row>
      <T v="small">{item.who}</T>
      <T v="small" muted>
        {item.reason}
      </T>
      {!!msg && <T v="small">{msg}</T>}
      {active && !msg && !m.canCancel && !m.canReschedule && !!m.blockedReason && (
        <T v="small" muted>
          {m.blockedReason}
        </T>
      )}
      {active && !msg && mode === "idle" && (m.canCancel || m.canReschedule) && (
        <Row style={{ marginTop: 4 }}>
          {m.canReschedule && <Button title="Cambiar horario" kind="ghost" onPress={() => setMode("move")} style={{ flex: 1, height: 42 }} />}
          {m.canCancel && <Button title="Cancelar" kind="ghost" onPress={() => setMode("cancel")} style={{ flex: 1, height: 42 }} />}
        </Row>
      )}
      {m.needsApproval && mode !== "idle" && (
        <T v="small" muted>
          Falta menos de 24 h: el cambio queda en revisión del profesional.
        </T>
      )}
      {mode === "cancel" && (
        <View style={{ gap: 8, marginTop: 4 }}>
          <T v="small">¿Cancelás este turno? El horario queda libre para otra persona.</T>
          <Row>
            <Button title="No" kind="ghost" onPress={() => setMode("idle")} style={{ flex: 1, height: 42 }} />
            <Button title="Sí, cancelar" kind="danger" loading={cancel.busy} onPress={() => void cancel.run()} style={{ flex: 1, height: 42 }} />
          </Row>
        </View>
      )}
      {mode === "move" && (
        <View style={{ gap: 10, marginTop: 4 }}>
          <T v="small">Elegí el horario nuevo:</T>
          <SlotPicker organizationId={item.organizationId} providerId={item.providerId} busy={move.busy} onPick={(s) => void move.run(s)} />
          <Button title="Volver" kind="ghost" onPress={() => setMode("idle")} style={{ height: 42 }} />
        </View>
      )}
      {!!(cancel.error || move.error) && <ErrorText>{cancel.error || move.error}</ErrorText>}
    </Card>
  );
}
