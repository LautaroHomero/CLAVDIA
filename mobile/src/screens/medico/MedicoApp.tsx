import { useCallback, useEffect, useState } from "react";
import { BackHandler, View } from "react-native";
import { dayLong } from "../../format";
import { useSession } from "../../session";
import type { AgendaEntry, CalendarResponse, MedicoAgenda } from "../../types";
import { Button, Card, Empty, ErrorText, Loading, Pill, Row, Screen, Section, T, TabBar, TopBar, useTheme } from "../../ui";
import { useFetch } from "../../use-fetch";
import { AccountButton } from "../Account";
import { Consulta, type ConsultaTarget } from "./Consulta";
import { Pacientes } from "./Pacientes";

type Tab = "hoy" | "agenda" | "pacientes" | "consulta";

/** App del profesional: la jornada en vivo, la agenda, sus pacientes y la consulta asistida. */
export function MedicoApp() {
  const t = useTheme();
  const [tab, setTab] = useState<Tab>("hoy");
  const [consulta, setConsulta] = useState<ConsultaTarget | null>(null);
  const [patient, setPatient] = useState<string | null>(null);

  const openConsulta = useCallback((target: ConsultaTarget) => {
    setConsulta(target);
    setTab("consulta");
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (tab === "pacientes" && patient) return setPatient(null), true;
      if (tab !== "hoy") return setTab("hoy"), true;
      return false;
    });
    return () => sub.remove();
  }, [tab, patient]);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TopBar right={<AccountButton />} />
      <View style={{ flex: 1 }}>
        {tab === "hoy" && <Hoy onConsult={(appointmentId) => openConsulta({ appointmentId })} />}
        {tab === "agenda" && <Agenda />}
        {tab === "pacientes" && (
          <Pacientes open={patient} onOpen={setPatient} onConsult={(patientId) => openConsulta({ patientId })} />
        )}
        {/* La consulta queda montada al cambiar de pestaña: si está grabando, sigue grabando. */}
        <View style={{ flex: 1, display: tab === "consulta" ? "flex" : "none" }}>
          <Consulta target={consulta} onTarget={setConsulta} />
        </View>
      </View>
      <TabBar<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "hoy", label: "Hoy" },
          { key: "agenda", label: "Agenda" },
          { key: "pacientes", label: "Pacientes" },
          { key: "consulta", label: "Consulta", badge: consulta !== null && tab !== "consulta" },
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

function Hoy({ onConsult }: { onConsult: (appointmentId: string) => void }) {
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

      {data.inAttention && <EntryCard label="En atención" e={data.inAttention} onConsult={onConsult} />}
      {data.next && <EntryCard label="Próximo" e={data.next} briefing={!data.inAttention ? data.briefing : null} onConsult={data.inAttention ? undefined : onConsult} />}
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

function EntryCard({
  label,
  e,
  briefing,
  onConsult,
}: {
  label: string;
  e: AgendaEntry;
  briefing?: string | null;
  onConsult?: (appointmentId: string) => void;
}) {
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
      {onConsult && <Button title="Abrir consulta" onPress={() => onConsult(e.appointmentId)} style={{ marginTop: 4 }} />}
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
