import { useEffect, useState } from "react";
import { apiUrl } from "../../api";
import { View } from "react-native";
import { dayLong, firstName, hm, parseLocal } from "../../format";
import { pushState, registerForPush, type PushState } from "../../notifications";
import { useSession } from "../../session";
import type { Indication, PatientAgenda } from "../../types";
import { Button, Card, ErrorText, Loading, Pill, Row, Screen, T, useAsync } from "../../ui";
import { useFetch } from "../../use-fetch";
import { CloseVisit, DayActions, DepositCard, openExternal, WaitlistButton } from "./actions";

function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function countdown(mins: number, inProgress: boolean): string {
  if (inProgress) return "Te están atendiendo";
  if (mins <= 0) return "Es tu turno";
  if (mins < 60) return `Faltan ${mins} min`;
  return `Faltan ${Math.floor(mins / 60)} h ${mins % 60} min`;
}

export function Inicio({
  onBook,
  latest,
  latestIsNew,
  onOpenIndications,
}: {
  onBook: () => void;
  latest: Indication | null;
  latestIsNew: boolean;
  onOpenIndications: () => void;
}) {
  const { actor } = useSession();
  // El día del turno la demora cambia minuto a minuto: se refresca seguido.
  const { data, error, reload } = useFetch<PatientAgenda>("/api/agenda", 20_000);
  const now = useNow();

  let card = error && !data ? null : <Loading />;
  if (data?.hasVisit) {
    let mins = 0;
    const target = data.estimated ?? data.scheduled;
    if (target) {
      const d = parseLocal(data.start);
      const [h, m] = target.split(":").map(Number);
      d.setHours(h, m, 0, 0);
      mins = Math.ceil((d.getTime() - now) / 60_000);
    }
    const moved = data.estimated && data.scheduled && data.estimated !== data.scheduled;
    const note = data.inProgress
      ? "Tu profesional te va a llamar en breve."
      : (data.notices.at(-1) ??
        (data.delayMinutes >= 5 ? `${data.provider} viene con demora. Te avisamos si cambia.` : "Tu turno viene en horario."));
    card = (
      <Card>
        <Row style={{ justifyContent: "space-between" }}>
          <T v="small" muted>
            Tu turno de hoy
          </T>
          {data.delayMinutes >= 5 && <Pill tone="warn">+{data.delayMinutes} min</Pill>}
        </Row>
        <Row style={{ alignItems: "baseline", gap: 10 }}>
          {moved && (
            <T v="h2" muted style={{ textDecorationLine: "line-through" }}>
              {data.scheduled}
            </T>
          )}
          <T v="big">{target ?? hm(data.start)}</T>
        </Row>
        <T v="h2">{countdown(mins, data.inProgress)}</T>
        <T v="small">{[data.provider, data.reason, data.organization].filter(Boolean).join(" · ")}</T>
        <T v="small" muted>
          {note}
        </T>
        {mins <= 0 && !data.inProgress && <CloseVisit appointmentId={data.appointmentId} onChanged={() => void reload()} />}
        {!data.inProgress && (
          <DayActions
            key={data.appointmentId}
            appointmentId={data.appointmentId}
            onTheWay={Boolean(data.onTheWay)}
            arrived={Boolean(data.arrived)}
            canCancel={Boolean(data.canCancel)}
            onChanged={() => void reload()}
          />
        )}
      </Card>
    );
  } else if (data && data.next) {
    card = (
      <Card>
        <T v="small" muted>
          Tu próximo turno
        </T>
        <T v="title">
          {dayLong(data.next.start)} · {hm(data.next.start)} h
        </T>
        <T v="small">{[data.next.provider, data.next.reason, data.next.organization].filter(Boolean).join(" · ")}</T>
        <T v="small" muted>
          El día del turno ves acá cuánto falta y si hay demora.
        </T>
        {!!data.next.link && <ConfirmLink link={data.next.link} />}
        <WaitlistButton organizationId={data.next.organizationId} appointmentId={data.next.appointmentId} />
      </Card>
    );
  } else if (data) {
    card = (
      <Card>
        <T v="h2">No tenés turnos próximos</T>
        <T v="small" muted>
          Elegí consultorio, práctica y horario.
        </T>
        <Button title="Sacar un turno" onPress={onBook} style={{ marginTop: 6 }} />
      </Card>
    );
  }

  const notices = data && !data.hasVisit ? data.notices : [];

  return (
    <Screen onRefresh={reload}>
      <T v="title">Hola, {actor ? firstName(actor.name) : ""}!</T>
      {!!error && !data && <ErrorText>{error}</ErrorText>}
      {(data?.pendingDeposits ?? []).map((p) => (
        <DepositCard key={p.appointmentId} p={p} />
      ))}
      {card}
      {notices.map((n, i) => (
        <Card key={i}>
          <T v="small">{n}</T>
        </Card>
      ))}
      {data && (data.hasVisit || data.next) && <Button title="Sacar otro turno" kind="ghost" onPress={onBook} />}
      {latest && (
        <Card onPress={onOpenIndications}>
          <Row style={{ justifyContent: "space-between" }}>
            <T v="small" muted>
              Última indicación
            </T>
            {latestIsNew && <Pill tone="warn">Nueva</Pill>}
          </Row>
          <T v="h2">{latest.title}</T>
          <T v="small" numberOfLines={2}>
            {latest.body}
          </T>
        </Card>
      )}
      <PushCard />
    </Screen>
  );
}

/** Link de un toque del recordatorio: confirmar, avisar que no puede ir y contarle al médico cómo está. */
function ConfirmLink({ link }: { link: string }) {
  // Sin APP_URL en el servidor el link viene relativo: se completa con la URL del backend.
  const open = useAsync(async () => openExternal(/^https?:/.test(link) ? link : apiUrl(link)));
  return (
    <View style={{ gap: 6, marginTop: 4 }}>
      <Button title="Confirmar o contarle al médico cómo estás" loading={open.busy} onPress={() => void open.run()} />
      {!!open.error && <ErrorText>{open.error}</ErrorText>}
    </View>
  );
}

function PushCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    pushState().then(setState, () => setState("unsupported"));
  }, []);
  if (!state || state === "on" || state === "unsupported") return null;
  if (state === "denied") {
    return (
      <T v="small" muted>
        Bloqueaste las notificaciones. Para recibir avisos de tu turno, activalas desde los ajustes del teléfono.
      </T>
    );
  }
  return (
    <View>
      <Card>
        <T v="h2">Recibí avisos de tu turno</T>
        <T v="small" muted>
          Confirmaciones, cambios y un recordatorio antes de cada turno.
        </T>
        <Button
          title="Activar avisos"
          loading={busy}
          onPress={async () => {
            setBusy(true);
            setState(await registerForPush(true));
            setBusy(false);
          }}
        />
      </Card>
    </View>
  );
}
