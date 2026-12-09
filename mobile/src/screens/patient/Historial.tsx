import { View } from "react-native";
import { dateShort } from "../../format";
import type { HistoryResponse } from "../../types";
import { Card, Divider, Empty, ErrorText, Loading, Row, Screen, Section, T } from "../../ui";
import { useFetch } from "../../use-fetch";

const STATUS: Record<string, string> = {
  completed: "Atendido",
  cancelled: "Cancelado",
  "no-show": "No asististe",
  scheduled: "Sin cerrar",
  "in-progress": "En curso",
  left: "Te retiraste",
};

/** Turnos pasados, estudios y medicación. Solo lectura. */
export function Historial() {
  const { data, error, reload } = useFetch<HistoryResponse>("/api/history");

  return (
    <Screen onRefresh={reload}>
      <T v="title">Historial</T>
      {!!error && !data && <ErrorText>{error}</ErrorText>}
      {!data && !error && <Loading />}
      {data && (
        <>
          {data.medications.length > 0 && (
            <Section title="Mi medicación">
              <Card style={{ paddingVertical: 4, gap: 0 }}>
                {data.medications.map((m, i) => (
                  <View key={m.name}>
                    {i > 0 && <Divider />}
                    <Row style={{ justifyContent: "space-between", paddingVertical: 10 }}>
                      <T v="body" style={{ flex: 1 }}>
                        {m.name}{" "}
                        <T v="small" muted>
                          {m.dose}
                        </T>
                      </T>
                      {m.chronic && (
                        <T v="small" muted>
                          Crónica
                        </T>
                      )}
                    </Row>
                  </View>
                ))}
              </Card>
            </Section>
          )}

          <Section title="Mis consultas">
            {data.visits.length === 0 && <Empty>Todavía no tenés consultas anteriores.</Empty>}
            {data.visits.map((v) => (
              <Card key={v.id}>
                <Row style={{ justifyContent: "space-between" }}>
                  <T v="h2">
                    {dateShort(v.date)} · {v.time}
                  </T>
                  <T v="small" muted>
                    {STATUS[v.status] ?? v.status}
                  </T>
                </Row>
                <T v="small">{v.reason}</T>
                <T v="small" muted>
                  {[v.professional, v.organization].filter(Boolean).join(" · ")}
                </T>
              </Card>
            ))}
          </Section>

          {data.labs.length > 0 && (
            <Section title="Estudios">
              {data.labs.map((l) => (
                <Card key={l.id}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <T v="h2">{l.panel}</T>
                    <T v="small" muted>
                      {dateShort(l.date)}
                    </T>
                  </Row>
                  <T v="small">{l.reviewed ? l.summary : "Tu profesional todavía lo está revisando."}</T>
                </Card>
              ))}
            </Section>
          )}
        </>
      )}
    </Screen>
  );
}
