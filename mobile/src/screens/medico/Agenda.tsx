import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { dayLong, parseLocal, ymd } from "../../format";
import type { CalendarDay, CalendarResponse } from "../../types";
import { Card, Empty, ErrorText, Loading, Row, Screen, T, useTheme } from "../../ui";
import { useFetch } from "../../use-fetch";

const WEEKDAY = ["D", "L", "M", "M", "J", "V", "S"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Lunes de la semana de `date` ("YYYY-MM-DD"). */
function mondayOf(date: string): Date {
  const d = parseLocal(`${date}T12:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/** Agenda del profesional: tira de la semana arriba y los turnos del día elegido abajo. */
export function Agenda() {
  const t = useTheme();
  const { data, error, reload } = useFetch<CalendarResponse>("/api/calendar", 60_000);
  const today = ymd(new Date());
  const [selected, setSelected] = useState(today);
  const [week, setWeek] = useState(() => ymd(mondayOf(today)));

  const byDate = useMemo(() => new Map<string, CalendarDay>((data?.days ?? []).map((d) => [d.date, d])), [data]);
  const days = useMemo(() => {
    const start = parseLocal(`${week}T12:00`);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return ymd(d);
    });
  }, [week]);

  function shift(weeks: number) {
    const d = parseLocal(`${week}T12:00`);
    d.setDate(d.getDate() + weeks * 7);
    setWeek(ymd(d));
    setSelected(ymd(d) <= today && today < ymd(new Date(d.getTime() + 7 * 864e5)) ? today : ymd(d));
  }
  function goToday() {
    setWeek(ymd(mondayOf(today)));
    setSelected(today);
  }

  const first = parseLocal(`${days[0]}T12:00`);
  const last = parseLocal(`${days[6]}T12:00`);
  const range =
    first.getMonth() === last.getMonth()
      ? `${first.getDate()} – ${last.getDate()} de ${MONTHS[last.getMonth()]}`
      : `${first.getDate()} de ${MONTHS[first.getMonth()].slice(0, 3)} – ${last.getDate()} de ${MONTHS[last.getMonth()].slice(0, 3)}`;
  const day = byDate.get(selected);

  return (
    <Screen onRefresh={reload}>
      <T v="title">Agenda</T>

      <Row style={{ justifyContent: "space-between" }}>
        <Pressable onPress={() => shift(-1)} hitSlop={12} accessibilityLabel="Semana anterior">
          <T v="h2">‹</T>
        </Pressable>
        <Pressable onPress={goToday} accessibilityLabel="Ir a hoy">
          <T v="body">{range}</T>
        </Pressable>
        <Pressable onPress={() => shift(1)} hitSlop={12} accessibilityLabel="Semana siguiente">
          <T v="h2">›</T>
        </Pressable>
      </Row>

      <Row style={{ justifyContent: "space-between" }}>
        {days.map((d) => {
          const on = d === selected;
          const n = byDate.get(d)?.items.length ?? 0;
          return (
            <Pressable
              key={d}
              onPress={() => setSelected(d)}
              accessibilityLabel={`${dayLong(`${d}T12:00`)}${n ? `, ${n} turnos` : ""}`}
              style={{
                flex: 1,
                alignItems: "center",
                gap: 4,
                paddingVertical: 8,
                marginHorizontal: 2,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: on ? t.accent : d === today ? t.muted : "transparent",
                backgroundColor: on ? t.accent : "transparent",
              }}
            >
              <T v="label" style={{ color: on ? t.onAccent : t.muted }}>
                {WEEKDAY[parseLocal(`${d}T12:00`).getDay()]}
              </T>
              <T v="h2" style={{ color: on ? t.onAccent : t.fg }}>
                {parseLocal(`${d}T12:00`).getDate()}
              </T>
              <View style={{ height: 5, width: 5, borderRadius: 3, backgroundColor: n ? (on ? t.onAccent : t.accent) : "transparent" }} />
            </Pressable>
          );
        })}
      </Row>

      <T v="small" muted>
        {dayLong(`${selected}T12:00`)}
        {day ? ` · ${day.items.length} ${day.items.length === 1 ? "turno" : "turnos"}${day.free ? ` · ${day.free} libres` : ""}` : ""}
      </T>
      {!!error && !data && <ErrorText>{error}</ErrorText>}
      {!data && !error && <Loading />}
      {data && !day && <Empty>{selected < today ? "No hay turnos para mostrar en este día." : "Sin turnos este día."}</Empty>}
      {day && (
        <Card style={{ gap: 12 }}>
          {day.items.map((it) => (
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
      )}
    </Screen>
  );
}
