import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { dayLong, ymd } from "../../format";
import { Card, Empty, ErrorText, Loading, Row, Screen, Section, T, useTheme } from "../../ui";
import { useFetch } from "../../use-fetch";

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const WEEKDAYS = ["L", "M", "M", "J", "V", "S", "D"];

interface GridResp {
  days: { date: string; appts: number; free: number }[];
}
interface DayResp {
  date: string;
  appointments: { id: string; time: string; patientName: string; reason: string; status: string; estimated?: string | null }[];
  freeSlots: { slotId: string; time: string }[];
}

const monday = (d: Date) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
};

/** Agenda del profesional como calendario: el mes con puntos en los días con turnos y, abajo, el día elegido. */
export function AgendaCalendario() {
  const t = useTheme();
  const today = ymd(new Date());
  const [sel, setSel] = useState(today);
  const [month, setMonth] = useState(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), 1);
  });

  // Grilla de 6 semanas que empieza el lunes anterior al día 1.
  const cells = useMemo(() => {
    const start = monday(month);
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [month]);
  const from = ymd(cells[0]);
  const to = ymd(cells[41]);

  const grid = useFetch<GridResp>(`/api/calendar-grid?from=${from}&to=${to}`, 60_000);
  const day = useFetch<DayResp>(`/api/calendar-grid?date=${sel}`, 30_000);
  const counts = useMemo(() => new Map((grid.data?.days ?? []).map((d) => [d.date, d])), [grid.data]);

  const move = (delta: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + delta, 1));
  const goToday = () => {
    const n = new Date();
    setMonth(new Date(n.getFullYear(), n.getMonth(), 1));
    setSel(today);
  };
  const reload = () => Promise.all([grid.reload(), day.reload()]);

  return (
    <Screen onRefresh={reload}>
      <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
        <T v="h2">
          {MONTHS[month.getMonth()]} {month.getFullYear()}
        </T>
        <Row style={{ gap: 6 }}>
          <Nav label="‹" onPress={() => move(-1)} />
          <Nav label="Hoy" onPress={goToday} wide />
          <Nav label="›" onPress={() => move(1)} />
        </Row>
      </Row>

      <Card style={{ padding: 8, gap: 2 }}>
        <Row>
          {WEEKDAYS.map((w, i) => (
            <View key={i} style={{ flex: 1, alignItems: "center", paddingVertical: 4 }}>
              <T v="label">{w}</T>
            </View>
          ))}
        </Row>
        {Array.from({ length: 6 }, (_, w) => (
          <Row key={w}>
            {cells.slice(w * 7, w * 7 + 7).map((c) => {
              const k = ymd(c);
              const on = k === sel;
              const outside = c.getMonth() !== month.getMonth();
              const n = counts.get(k)?.appts ?? 0;
              return (
                <Pressable
                  key={k}
                  onPress={() => {
                    setSel(k);
                    if (outside) setMonth(new Date(c.getFullYear(), c.getMonth(), 1));
                  }}
                  accessibilityLabel={`${c.getDate()} de ${MONTHS[c.getMonth()]}, ${n} turnos`}
                  style={{ flex: 1, alignItems: "center", paddingVertical: 6 }}
                >
                  <View
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 19,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: on ? t.accent : "transparent",
                      borderWidth: k === today && !on ? 1 : 0,
                      borderColor: t.accent,
                    }}
                  >
                    <T v="body" color={on ? t.onAccent : outside ? t.muted : t.fg} style={{ fontVariant: ["tabular-nums"] }}>
                      {c.getDate()}
                    </T>
                  </View>
                  <View style={{ height: 6, marginTop: 2, flexDirection: "row", gap: 2 }}>
                    {n > 0 && <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: outside ? t.muted : t.accent }} />}
                    {n > 3 && <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: outside ? t.muted : t.accent }} />}
                  </View>
                </Pressable>
              );
            })}
          </Row>
        ))}
      </Card>

      <Section title={`${dayLong(`${sel}T12:00`)} · ${day.data ? `${day.data.appointments.length} turnos` : "…"}`}>
        {!!day.error && !day.data && <ErrorText>{day.error}</ErrorText>}
        {!day.data && !day.error && <Loading />}
        {day.data && day.data.appointments.length === 0 && <Empty>No hay turnos este día.</Empty>}
        {day.data && day.data.appointments.length > 0 && (
          <Card style={{ gap: 12 }}>
            {day.data.appointments.map((a) => (
              <Row key={a.id} style={{ alignItems: "flex-start" }}>
                <T v="body" style={{ width: 54, fontVariant: ["tabular-nums"] }}>
                  {a.estimated ?? a.time}
                </T>
                <View style={{ flex: 1 }}>
                  <T v="body">{a.patientName}</T>
                  <T v="small" muted>
                    {a.reason}
                    {a.status === "in-progress" ? " · en atención" : a.status === "completed" ? " · atendido" : ""}
                  </T>
                </View>
              </Row>
            ))}
          </Card>
        )}
        {day.data && day.data.freeSlots.length > 0 && (
          <T v="small" muted style={{ marginTop: 6 }}>
            {day.data.freeSlots.length} horarios libres
          </T>
        )}
      </Section>
    </Screen>
  );
}

function Nav({ label, onPress, wide }: { label: string; onPress: () => void; wide?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={{ minWidth: wide ? 48 : 36, height: 36, borderRadius: 8, borderWidth: 1, borderColor: t.border, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 }}
    >
      <T v="body">{label}</T>
    </Pressable>
  );
}
