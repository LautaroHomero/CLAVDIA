import { useState } from "react";
import { Switch, View } from "react-native";
import { api } from "../../api";
import { dateShort } from "../../format";
import type { HistoryResponse } from "../../types";
import { Card, Divider, Empty, ErrorText, Loading, Row, Screen, Section, T, useTheme } from "../../ui";
import { useFetch } from "../../use-fetch";

const STATUS: Record<string, string> = {
  completed: "Atendido",
  cancelled: "Cancelado",
  "no-show": "No asististe",
  scheduled: "Sin cerrar",
  "in-progress": "En curso",
  left: "Te retiraste",
};

/** Turnos pasados, estudios y medicación (solo lectura), y con qué consultorios comparte su historia. */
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
          <SharingSection />
        </>
      )}
    </Screen>
  );
}

type Sharing = { organizations: { organizationId: string; name: string; shareHistory: boolean }[] };

/**
 * Consentimiento (igual que la PWA): qué consultorio ve también lo que le anotaron en los otros.
 * Solo tiene sentido con dos consultorios o más.
 */
function SharingSection() {
  const t = useTheme();
  const { data, reload } = useFetch<Sharing>("/api/history/sharing");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  if (!data || data.organizations.length < 2) return null;

  async function toggle(organizationId: string, share: boolean) {
    setBusy(organizationId);
    setError("");
    try {
      await api("/api/history/sharing", { method: "PATCH", body: { organizationId, share } });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Section title="Quién ve tu historia">
      <T v="small" muted>
        Cada consultorio ve lo que te atendieron ahí. Si habilitás uno, también ve lo que te anotaron en los demás. Tus
        alergias y medicación las ven siempre, por seguridad.
      </T>
      <Card style={{ paddingVertical: 4, gap: 0 }}>
        {data.organizations.map((o, i) => (
          <View key={o.organizationId}>
            {i > 0 && <Divider />}
            <Row style={{ justifyContent: "space-between", paddingVertical: 10 }}>
              <View style={{ flex: 1 }}>
                <T v="body">{o.name}</T>
                <T v="small" muted>
                  {o.shareHistory ? "Ve todo" : "Solo lo suyo"}
                </T>
              </View>
              <Switch
                value={o.shareHistory}
                disabled={busy === o.organizationId}
                onValueChange={(v) => void toggle(o.organizationId, v)}
                trackColor={{ true: t.accent, false: t.border }}
                accessibilityLabel={`Compartir mi historia con ${o.name}`}
              />
            </Row>
          </View>
        ))}
      </Card>
      {!!error && <ErrorText>{error}</ErrorText>}
    </Section>
  );
}
