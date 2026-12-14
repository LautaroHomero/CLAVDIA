import { View } from "react-native";
import { dayLong } from "../../format";
import type { CalendarResponse } from "../../types";
import { Card, Empty, ErrorText, Loading, Row, Screen, Section, T } from "../../ui";
import { useFetch } from "../../use-fetch";

/** Lista de los próximos días con sus turnos. */
export function AgendaLista() {
  const { data, error, reload } = useFetch<CalendarResponse>("/api/calendar", 60_000);
  return (
    <Screen onRefresh={reload}>
      <T v="title">Agenda</T>
      {!!error && !data && <ErrorText>{error}</ErrorText>}
      {!data && !error && <Loading />}
      {data && data.days.length === 0 && <Empty>No tenés turnos próximos.</Empty>}
      {data?.days.map((d) => (
        <Section key={d.date} title={`${dayLong(`${d.date}T12:00`)} · ${d.items.length} turnos${d.free ? ` · ${d.free} libres` : ""}`}>
          <Card style={{ gap: 12 }}>
            {d.items.map((it) => (
              <Row key={it.id} style={{ alignItems: "flex-start" }}>
                <T v="body" style={{ width: 54, fontVariant: ["tabular-nums"] }}>
                  {it.estimated ?? it.time}
                </T>
                <View style={{ flex: 1 }}>
                  <T v="body">
                    {it.who}
                    {it.birthday ? " 🎂" : ""}
                  </T>
                  <T v="small" muted>
                    {it.reason}
                    {it.status === "in-progress" ? " · en atención" : it.status === "completed" ? " · atendido" : ""}
                  </T>
                </View>
              </Row>
            ))}
          </Card>
        </Section>
      ))}
    </Screen>
  );
}
