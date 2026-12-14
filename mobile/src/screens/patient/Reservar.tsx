import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api } from "../../api";
import { dayLong, dayShort, hm, money } from "../../format";
import type { SearchOrg, SearchProvider, SearchSlot } from "../../types";
import { Button, Card, Chips, Empty, ErrorText, Field, Loading, Row, Screen, T, useAsync, useTheme } from "../../ui";
import { openExternal, WaitlistButton } from "./actions";

/*
 * Sacar turno, en tres pasos y una sola pantalla que va creciendo:
 * 1) qué necesitás (práctica o especialidad) y, opcional, en cuál de tus consultorios;
 * 2) consultorio → profesional → práctica → día → horario;
 * 3) confirmar. Todo pasa por GET /api/search/availability y POST /api/appointments:
 *    la política de reserva del consultorio se aplica en el servidor.
 */

interface MyOrg {
  organizationId: string;
  name: string;
  bookable: boolean;
}
interface Pick {
  org: SearchOrg;
  provider: SearchProvider;
  itemId: string | null;
  slot: SearchSlot;
}

export function Reservar({ onClose, onBooked }: { onClose: () => void; onBooked: () => void }) {
  const [q, setQ] = useState("");
  const [orgId, setOrgId] = useState<string | null>(null);
  const [mine, setMine] = useState<MyOrg[]>([]);
  const [results, setResults] = useState<SearchOrg[] | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** Seña online: el turno queda retenido hasta `holdUntil` esperando el pago. */
  const [deposit, setDeposit] = useState<{ payUrl: string; amount: number; holdUntil: string } | null>(null);

  useEffect(() => {
    api<{ mine: MyOrg[] }>("/api/search/availability?mine=1")
      .then((r) => setMine(r.mine.filter((o) => o.bookable)))
      .catch(() => {});
  }, []);

  const search = useAsync(async () => {
    setPick(null);
    const base = orgId ? `organizationId=${encodeURIComponent(orgId)}&` : "";
    const term = encodeURIComponent(q.trim());
    // Un solo campo: primero como especialidad ("cardiología"), si no hay nada, como práctica ("crioterapia").
    let r = await api<{ results: SearchOrg[] }>(`/api/search/availability?${base}specialty=${term}`);
    if (r.results.length === 0 && term) r = await api<{ results: SearchOrg[] }>(`/api/search/availability?${base}item=${term}`);
    setResults(r.results);
  });

  // Arranca mostrando lo disponible en tus consultorios.
  useEffect(() => {
    void search.run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  const book = useAsync(async () => {
    if (!pick) return;
    const item = pick.provider.items.find((i) => i.itemId === pick.itemId) ?? pick.provider.items[0];
    const r = await api<{
      appointment: { start: string; provider?: string };
      deposit?: { payUrl: string | null; amount: number; holdUntil: string | null } | null;
    }>("/api/appointments", {
      method: "POST",
      body: {
        slotId: pick.slot.slotId,
        organizationId: pick.org.organizationId,
        itemId: item?.itemId,
        reason: item?.name ?? "Consulta",
      },
    });
    setDeposit(r.deposit?.payUrl ? { payUrl: r.deposit.payUrl, amount: r.deposit.amount, holdUntil: r.deposit.holdUntil ?? "" } : null);
    setDone(`${dayLong(r.appointment.start)} · ${hm(r.appointment.start)} h con ${r.appointment.provider ?? pick.provider.name}`);
  });

  if (done) {
    return (
      <Screen>
        <T v="title">{deposit ? "Falta la seña" : "¡Listo!"}</T>
        <Card>
          <T v="small" muted>
            {deposit ? "Turno reservado" : "Turno confirmado"}
          </T>
          <T v="h2">{done}</T>
          <T v="small" muted>
            {deposit
              ? `El consultorio pide una seña de ${money(deposit.amount)}. Pagala${deposit.holdUntil ? ` antes de las ${hm(deposit.holdUntil)}` : " pronto"} o el horario se libera.`
              : "Te vamos a avisar antes del turno."}
          </T>
          {deposit && <PayButton url={deposit.payUrl} />}
        </Card>
        <Button title="Ver mis turnos" onPress={onBooked} />
      </Screen>
    );
  }

  if (pick) {
    const item = pick.provider.items.find((i) => i.itemId === pick.itemId) ?? pick.provider.items[0];
    return (
      <Screen>
        <T v="title">Confirmá tu turno</T>
        <Card>
          <T v="h2">
            {dayLong(pick.slot.start)} · {hm(pick.slot.start)} h
          </T>
          <T v="small">
            {pick.provider.name} · {pick.provider.specialty}
          </T>
          <T v="small" muted>
            {[pick.org.name, pick.org.address].filter(Boolean).join(" · ")}
          </T>
          {item && (
            <T v="small">
              {item.name}
              {item.amount > 0 ? ` · ${money(item.amount)}` : ""}
            </T>
          )}
        </Card>
        {!!book.error && <ErrorText>{book.error}</ErrorText>}
        <Button title="Confirmar turno" onPress={() => void book.run()} loading={book.busy} />
        <Button title="Elegir otro horario" kind="ghost" onPress={() => setPick(null)} />
      </Screen>
    );
  }

  return (
    <Screen
      onRefresh={search.run}
      header={
        <Row style={{ justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 12 }}>
          <T v="title">Sacar turno</T>
          <Button title="Cerrar" kind="ghost" onPress={onClose} style={{ height: 36 }} />
        </Row>
      }
    >
      <Field
        label="¿Qué necesitás? (especialidad o práctica)"
        placeholder="Ej.: traumatología, control, kinesiología"
        value={q}
        onChangeText={setQ}
        returnKeyType="search"
        onSubmitEditing={() => void search.run()}
      />
      {mine.length > 1 && (
        <Chips
          value={orgId ?? "all"}
          onChange={(v) => setOrgId(v === "all" ? null : v)}
          options={[{ value: "all", label: "Todos" }, ...mine.map((o) => ({ value: o.organizationId, label: o.name }))]}
        />
      )}
      <Button title="Buscar horarios" onPress={() => void search.run()} loading={search.busy} />
      {!!search.error && <ErrorText>{search.error}</ErrorText>}
      {search.busy && !results && <Loading />}
      {results && results.length === 0 && (
        <Empty>No encontramos horarios para eso. Probá con otra palabra o llamá al consultorio.</Empty>
      )}
      {results && results.length === 0 && orgId && (
        <WaitlistButton organizationId={orgId} label="Avisame cuando haya un horario" />
      )}
      {results?.map((org) => (
        <View key={org.organizationId} style={{ gap: 10 }}>
          <View>
            <T v="h2">{org.name}</T>
            {!!(org.address || org.city) && (
              <T v="small" muted>
                {[org.address, org.city].filter(Boolean).join(" · ")}
              </T>
            )}
          </View>
          {org.providers.map((p) => (
            <ProviderCard
              key={p.providerId}
              provider={p}
              onPick={(slot, itemId) => setPick({ org, provider: p, slot, itemId })}
            />
          ))}
        </View>
      ))}
    </Screen>
  );
}

function ProviderCard({
  provider,
  onPick,
}: {
  provider: SearchProvider;
  onPick: (slot: SearchSlot, itemId: string | null) => void;
}) {
  const t = useTheme();
  const [itemId, setItemId] = useState<string | null>(provider.items[0]?.itemId ?? null);
  const byDay = useMemo(() => {
    const m = new Map<string, SearchSlot[]>();
    for (const s of provider.slots) {
      const d = s.start.slice(0, 10);
      m.set(d, [...(m.get(d) ?? []), s]);
    }
    return m;
  }, [provider.slots]);
  const days = [...byDay.keys()];
  const [day, setDay] = useState(days[0] ?? null);

  return (
    <Card>
      <T v="h2">{provider.name}</T>
      <T v="small" muted>
        {provider.specialty}
      </T>
      {provider.items.length > 1 && (
        <Chips
          value={itemId}
          onChange={setItemId}
          options={provider.items.map((i) => ({
            value: i.itemId,
            label: i.amount > 0 ? `${i.name} · ${money(i.amount)}` : i.name,
          }))}
        />
      )}
      {days.length > 1 && (
        <Chips value={day} onChange={setDay} options={days.map((d) => ({ value: d, label: dayShort(`${d}T12:00`) }))} />
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
        {(day ? (byDay.get(day) ?? []) : []).map((s) => (
          <Pressable
            key={s.slotId}
            onPress={() => onPick(s, itemId)}
            style={({ pressed }) => ({
              minWidth: 72,
              height: 40,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: t.border,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text style={{ color: t.fg, fontSize: 15, fontVariant: ["tabular-nums"] }}>{hm(s.start)}</Text>
          </Pressable>
        ))}
      </View>
      {days.length === 1 && day && (
        <T v="small" muted>
          {dayLong(`${day}T12:00`)}
        </T>
      )}
    </Card>
  );
}

function PayButton({ url }: { url: string }) {
  const pay = useAsync(async () => openExternal(url));
  return (
    <View style={{ gap: 6, marginTop: 4 }}>
      <Button title="Pagar con Mercado Pago" loading={pay.busy} onPress={() => void pay.run()} />
      {!!pay.error && <ErrorText>{pay.error}</ErrorText>}
    </View>
  );
}
