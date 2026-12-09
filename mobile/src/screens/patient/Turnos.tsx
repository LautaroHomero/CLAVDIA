import { useState } from "react";
import { View } from "react-native";
import { api } from "../../api";
import { dayLong } from "../../format";
import type { CalendarItem, CalendarResponse } from "../../types";
import { Button, Card, Empty, ErrorText, Loading, Pill, Row, Screen, Section, T, useAsync } from "../../ui";
import { useFetch } from "../../use-fetch";

export function Turnos({ onBook, onChanged }: { onBook: () => void; onChanged: () => void }) {
  const { data, error, reload } = useFetch<CalendarResponse>("/api/calendar");

  return (
    <Screen onRefresh={reload}>
      <Row style={{ justifyContent: "space-between" }}>
        <T v="title">Mis turnos</T>
      </Row>
      <Button title="Sacar un turno" onPress={onBook} />
      {!!error && !data && <ErrorText>{error}</ErrorText>}
      {!data && !error && <Loading />}
      {data && data.days.length === 0 && <Empty>No tenés turnos próximos.</Empty>}
      {data?.days.map((d) => (
        <Section key={d.date} title={dayLong(`${d.date}T12:00`)}>
          {d.items.map((it) => (
            <TurnoCard
              key={it.id}
              item={it}
              onCancelled={() => {
                void reload();
                onChanged();
              }}
            />
          ))}
        </Section>
      ))}
    </Screen>
  );
}

function TurnoCard({ item, onCancelled }: { item: CalendarItem; onCancelled: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState("");
  const cancel = useAsync(async () => {
    const r = await api<{ pending: boolean; message?: string }>(`/api/appointments/${item.id}`, { method: "DELETE" });
    if (r.pending) {
      setMsg(r.message ?? "Tu pedido quedó en revisión.");
      setConfirming(false);
    } else onCancelled();
  });
  const canCancel = item.status === "scheduled";

  return (
    <Card>
      <Row style={{ justifyContent: "space-between" }}>
        <T v="h2">
          {item.estimated && item.estimated !== item.time ? `${item.estimated} (era ${item.time})` : item.time} h
        </T>
        {item.status === "in-progress" && <Pill>En atención</Pill>}
      </Row>
      <T v="small">{item.who}</T>
      <T v="small" muted>
        {[item.reason, item.address].filter(Boolean).join(" · ")}
      </T>
      {!!msg && (
        <T v="small" muted>
          {msg}
        </T>
      )}
      {!!cancel.error && <ErrorText>{cancel.error}</ErrorText>}
      {canCancel && !msg && !confirming && (
        <Button title="Cancelar turno" kind="ghost" onPress={() => setConfirming(true)} style={{ marginTop: 4, height: 42 }} />
      )}
      {confirming && (
        <View style={{ gap: 8, marginTop: 4 }}>
          <T v="small">¿Cancelás este turno? El horario queda libre para otra persona.</T>
          <Row>
            <Button title="No" kind="ghost" onPress={() => setConfirming(false)} style={{ flex: 1, height: 42 }} />
            <Button
              title="Sí, cancelar"
              kind="danger"
              loading={cancel.busy}
              onPress={() => void cancel.run()}
              style={{ flex: 1, height: 42 }}
            />
          </Row>
        </View>
      )}
    </Card>
  );
}
