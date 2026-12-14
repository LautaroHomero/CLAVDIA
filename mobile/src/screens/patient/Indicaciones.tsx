import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import type { Indication } from "../../types";
import { dateShort, ymd } from "../../format";
import { MAX_DAYS, type MedPlan, lastDay, medName, suggestPlan, timesEvery } from "../../med-plan";
import { type MedReminder, loadMedReminders, removeMedReminder, saveMedReminder } from "../../med-reminders";
import { Button, Card, Chips, Empty, ErrorText, Loading, Row, Screen, T } from "../../ui";

const KIND: Record<Indication["kind"], string> = {
  mensaje: "Indicaciones",
  receta: "Receta",
  orden: "Estudios",
  derivacion: "Interconsulta",
};

const EVERY = [
  { value: "6", label: "Cada 6 h" },
  { value: "8", label: "Cada 8 h" },
  { value: "12", label: "Cada 12 h" },
  { value: "24", label: "1 vez al día" },
];
const pad = (n: number) => String(n).padStart(2, "0");

/** Indicaciones agrupadas por profesional (y consultorio); primero el que más recientemente te indicó algo. */
function groupByProvider(items: Indication[]) {
  const groups = new Map<string, { key: string; provider: string | null; organization: string; items: Indication[] }>();
  for (const i of items) {
    const key = `${i.provider ?? ""}|${i.organization}`;
    const g = groups.get(key) ?? { key, provider: i.provider, organization: i.organization, items: [] };
    g.items.push(i);
    groups.set(key, g);
  }
  return [...groups.values()]; // `items` ya viene ordenado por fecha: el orden de inserción es el de recencia
}

/** Lo que tu profesional te dejó al cerrar la consulta. Las recetas se pueden convertir en recordatorios. */
export function Indicaciones({
  data,
  error,
  reload,
}: {
  data: Indication[] | null;
  error: string;
  reload: () => Promise<void>;
}) {
  const [reminders, setReminders] = useState<Record<string, MedReminder>>({});
  const refresh = useCallback(async () => {
    setReminders(Object.fromEntries((await loadMedReminders()).map((r) => [r.id, r])));
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <Screen onRefresh={reload}>
      <T v="title">Indicaciones</T>
      <T v="small" muted>
        Lo que te indicó tu profesional. Ante cualquier duda, consultalo con él o ella.
      </T>
      {!!error && !data && <ErrorText>{error}</ErrorText>}
      {!data && !error && <Loading />}
      {data && data.length === 0 && <Empty>Todavía no tenés indicaciones.</Empty>}
      {groupByProvider(data ?? []).map((g) => (
        <View key={g.key} style={{ gap: 10 }}>
          <View style={{ marginTop: 8 }}>
            <T v="h2">{g.provider ?? "Tu consultorio"}</T>
            {!!g.organization && (
              <T v="small" muted>
                {g.organization}
              </T>
            )}
          </View>
          {g.items.map((i) => (
            <Card key={`${i.kind}-${i.id}`}>
              <Row style={{ justifyContent: "space-between" }}>
                <T v="label">{KIND[i.kind]}</T>
                <T v="small" muted>
                  {dateShort(i.date.slice(0, 10))}
                </T>
              </Row>
              <T v="h2">{i.title}</T>
              {!!i.body && <T v="body">{i.body}</T>}
              {i.kind === "receta" && <MedReminderEditor indication={i} current={reminders[i.id]} onChanged={refresh} />}
            </Card>
          ))}
        </View>
      ))}
    </Screen>
  );
}

/** "Recordarme": horarios y días de tratamiento, sugeridos desde la posología y editables. */
function MedReminderEditor({
  indication,
  current,
  onChanged,
}: {
  indication: Indication;
  current?: MedReminder;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [every, setEvery] = useState("24");
  const [first, setFirst] = useState(9);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  function openEditor() {
    const sug = suggestPlan(`${indication.title}\n${indication.body}`);
    const e = EVERY.find((o) => Number(o.value) === sug.everyHours);
    setEvery(e ? e.value : "24");
    setFirst(current ? Number(current.plan.times[0].slice(0, 2)) : 9);
    setDays(current?.plan.days ?? sug.days ?? 7);
    setErr("");
    setOpen(true);
  }

  const times = timesEvery(Number(every), first);

  async function save() {
    setBusy(true);
    setErr("");
    const plan: MedPlan = { times, days, startDate: ymd(new Date()) };
    const r = await saveMedReminder({ id: indication.id, name: medName(indication.title), plan });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    await onChanged();
    setOpen(false);
  }

  async function remove() {
    setBusy(true);
    await removeMedReminder(indication.id);
    await onChanged();
    setBusy(false);
    setOpen(false);
  }

  if (!open) {
    return (
      <View style={{ gap: 8 }}>
        {current && (
          <T v="small" muted>
            Te recordamos {current.plan.times.join(" · ")} hasta el {dateShort(lastDay(current.plan))}.
          </T>
        )}
        <Button kind="ghost" title={current ? "Cambiar recordatorio" : "Recordarme tomarla"} onPress={openEditor} />
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <T v="label">Recordatorio</T>
      <Chips options={EVERY} value={every} onChange={setEvery} />
      <Row style={{ justifyContent: "space-between" }}>
        <T v="body">Primera toma · {pad(first)}:00</T>
        <Row>
          <Button kind="ghost" title="−" onPress={() => setFirst((h) => (h + 23) % 24)} style={{ height: 38, minWidth: 44 }} />
          <Button kind="ghost" title="+" onPress={() => setFirst((h) => (h + 1) % 24)} style={{ height: 38, minWidth: 44 }} />
        </Row>
      </Row>
      <Row style={{ justifyContent: "space-between" }}>
        <T v="body">
          Durante {days} {days === 1 ? "día" : "días"}
        </T>
        <Row>
          <Button kind="ghost" title="−" onPress={() => setDays((d) => Math.max(1, d - 1))} style={{ height: 38, minWidth: 44 }} />
          <Button kind="ghost" title="+" onPress={() => setDays((d) => Math.min(MAX_DAYS, d + 1))} style={{ height: 38, minWidth: 44 }} />
        </Row>
      </Row>
      <T v="small" muted>
        Avisos a las {times.join(" · ")}. Los armamos con lo que dice la receta: revisalo antes de guardar.
      </T>
      {!!err && <ErrorText>{err}</ErrorText>}
      <Button title="Guardar recordatorio" loading={busy} onPress={save} />
      <Row style={{ justifyContent: "center", gap: 10 }}>
        <Button kind="ghost" title="Cancelar" disabled={busy} onPress={() => setOpen(false)} />
        {current && <Button kind="danger" title="Quitar" disabled={busy} onPress={remove} />}
      </Row>
    </View>
  );
}
