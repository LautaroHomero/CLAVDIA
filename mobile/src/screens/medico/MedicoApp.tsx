import { useEffect, useState } from "react";
import { BackHandler, View } from "react-native";
import { dayLong } from "../../format";
import { useSession } from "../../session";
import type { AgendaEntry, CalendarResponse, MedicoAgenda } from "../../types";
import { Card, Empty, ErrorText, Loading, Pill, Row, Screen, Section, T, TabBar, TopBar, useTheme } from "../../ui";
import { useFetch } from "../../use-fetch";
import { AccountButton } from "../Account";

type Tab = "hoy" | "agenda";

/** App del profesional: la jornada en vivo y la agenda de los próximos días. Solo lectura. */
export function MedicoApp() {
  const t = useTheme();
  const [tab, setTab] = useState<Tab>("hoy");

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (tab !== "hoy") return setTab("hoy"), true;
      return false;
    });
    return () => sub.remove();
  }, [tab]);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TopBar right={<AccountButton />} />
      <View style={{ flex: 1 }}>{tab === "hoy" ? <Hoy /> : <Agenda />}</View>
      <TabBar<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "hoy", label: "Hoy" },
          { key: "agenda", label: "Agenda" },
        ]}
      />
    </View>
  );
}

const RUNNING: Record<MedicoAgenda["running"], string> = {
  "en horario": "En horario",
  atrasada: "Atrasada",
  adelantada: "Adelantada",
};

function Hoy() {
  const { actor } = useSession();
  const { data, error, reload } = useFetch<MedicoAgenda>("/api/agenda", 20_000);
  if (!data) {
    return (
      <Screen onRefresh={reload}>
        {error ? <ErrorText>{error}</ErrorText> : <Loading />}
      </Screen>
    );
  }
  const late = data.offsetMinutes;
  return (
    <Screen onRefresh={reload}>
      <View style={{ gap: 4 }}>
        <T v="title">{data.organization}</T>
        <T v="small" muted>
          {actor?.activeOrg?.specialty ?? ""}
        </T>
      </View>

      <Card>
        <Row style={{ justifyContent: "space-between" }}>
          <T v="small" muted>
            Consultorio · ahora
          </T>
          <Pill tone={data.running === "atrasada" ? "warn" : undefined}>
            {RUNNING[data.running]}
            {late > 5 ? ` · +${late} min` : late < -5 ? ` · ${late} min` : ""}
          </Pill>
        </Row>
        <T v="big">{data.clock}</T>
        <T v="small" muted>
          {data.attendedToday} atendidos hoy · {data.upcoming.length + (data.next ? 1 : 0)} por atender
        </T>
      </Card>

      {data.inAttention && <EntryCard label="En atención" e={data.inAttention} />}
      {data.next && <EntryCard label="Próximo" e={data.next} briefing={!data.inAttention ? data.briefing : null} />}
      {!data.inAttention && !data.next && <Empty>No quedan pacientes por hoy.</Empty>}

      {data.upcoming.length > 0 && (
        <Section title="Después">
          <Card style={{ gap: 12 }}>
            {data.upcoming.map((e) => (
              <Row key={e.appointmentId} style={{ alignItems: "flex-start" }}>
                <T v="body" style={{ width: 54, fontVariant: ["tabular-nums"] }}>
                  {e.estimated}
                </T>
                <View style={{ flex: 1 }}>
                  <T v="body">
                    {e.patientName}
                    {e.isBirthday ? " 🎂" : ""}
                  </T>
                  <T v="small" muted>
                    {e.reason}
                    {e.waitingSince ? " · en sala de espera" : ""}
                  </T>
                </View>
              </Row>
            ))}
          </Card>
        </Section>
      )}
    </Screen>
  );
}

function EntryCard({ label, e, briefing }: { label: string; e: AgendaEntry; briefing?: string | null }) {
  return (
    <Card>
      <Row style={{ justifyContent: "space-between" }}>
        <T v="small" muted>
          {label}
        </T>
        {e.waitingSince && <Pill>En sala de espera</Pill>}
      </Row>
      <T v="h2">
        {e.patientName}
        {e.isBirthday ? " 🎂" : ""}
      </T>
      <T v="small">
        {e.estimated !== e.scheduled ? `${e.estimated} (turno ${e.scheduled})` : e.scheduled} · {e.reason}
      </T>
      {!!briefing && (
        <T v="small" muted>
          {briefing}
        </T>
      )}
    </Card>
  );
}

function Agenda() {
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
