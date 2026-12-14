import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useState } from "react";
import { BackHandler, View } from "react-native";
import { scheduleMedReminders } from "../../med-reminders";
import { syncReminders } from "../../notifications";
import type { Indication } from "../../types";
import { TabBar, TopBar, useTheme } from "../../ui";
import { useFetch } from "../../use-fetch";
import { AccountButton } from "../Account";
import { Historial } from "./Historial";
import { Inicio } from "./Inicio";
import { Indicaciones } from "./Indicaciones";
import { Reservar } from "./Reservar";
import { Turnos } from "./Turnos";

type Tab = "inicio" | "turnos" | "indicaciones" | "historial";
const SEEN_KEY = "klavdia.indicationsSeen";

export function PatientApp() {
  const t = useTheme();
  const [tab, setTab] = useState<Tab>("inicio");
  const [reserving, setReserving] = useState(false);
  // Contador para que Turnos/Inicio recarguen después de reservar o cancelar.
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  // Las indicaciones se piden una vez acá: Inicio muestra la última y la pestaña marca si hay nuevas.
  const ind = useFetch<{ items: Indication[] }>("/api/indications", 5 * 60_000);
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    SecureStore.getItemAsync(SEEN_KEY).then(setSeen, () => setSeen(""));
  }, []);
  const newest = ind.data?.items[0]?.date ?? "";
  const hasNew = seen !== null && newest > seen;

  useEffect(() => {
    if (tab !== "indicaciones" || !newest) return;
    setSeen(newest);
    void SecureStore.setItemAsync(SEEN_KEY, newest);
  }, [tab, newest]);

  // Recordatorios locales al día: al abrir y cada vez que cambia un turno.
  useEffect(() => {
    void syncReminders().then(() => scheduleMedReminders());
  }, [version]);

  // Botón "atrás" de Android: cierra la reserva, después vuelve a Inicio, después sale.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (reserving) return setReserving(false), true;
      if (tab !== "inicio") return setTab("inicio"), true;
      return false;
    });
    return () => sub.remove();
  }, [reserving, tab]);

  const startBooking = () => setReserving(true);

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TopBar right={<AccountButton />} />
      <View style={{ flex: 1 }}>
        {reserving ? (
          <Reservar
            onClose={() => setReserving(false)}
            onBooked={() => {
              bump();
              setReserving(false);
              setTab("turnos");
            }}
          />
        ) : tab === "inicio" ? (
          <Inicio
            key={version}
            onBook={startBooking}
            latest={ind.data?.items[0] ?? null}
            latestIsNew={hasNew}
            onOpenIndications={() => setTab("indicaciones")}
          />
        ) : tab === "turnos" ? (
          <Turnos key={version} onBook={startBooking} onChanged={bump} />
        ) : tab === "indicaciones" ? (
          <Indicaciones data={ind.data?.items ?? null} error={ind.error} reload={ind.reload} />
        ) : (
          <Historial />
        )}
      </View>
      <TabBar<Tab>
        value={tab}
        onChange={(k) => {
          setReserving(false);
          setTab(k);
        }}
        tabs={[
          { key: "inicio", label: "Inicio" },
          { key: "turnos", label: "Turnos" },
          { key: "indicaciones", label: "Indicaciones", badge: hasNew },
          { key: "historial", label: "Historial" },
        ]}
      />
    </View>
  );
}
