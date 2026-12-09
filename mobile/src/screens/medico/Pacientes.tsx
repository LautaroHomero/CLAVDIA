// Pacientes del consultorio para el profesional: buscar, ver la ficha y su historia clínica
// (solo las consultas que firmó este profesional, igual que en la web) y abrir una consulta.

import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { dateShort } from "../../format";
import type { PatientFicha, PatientHit, SignedVisit } from "../../types";
import { Button, Card, Empty, ErrorText, Field, Loading, Pill, Row, Screen, Section, T } from "../../ui";
import { useFetch } from "../../use-fetch";

/** Buscador de pacientes (lo usa también "Consulta sin turno"). */
export function PatientSearch({ onPick, compact }: { onPick: (p: PatientHit) => void; compact?: boolean }) {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);
  // En "compact" no se lista nada hasta escribir (evita bajar 200 fichas para elegir una).
  const path = compact && debounced.length < 2 ? null : `/api/patients/search?q=${encodeURIComponent(debounced)}`;
  const { data, error } = useFetch<{ count: number; shown: number; matches: PatientHit[] }>(path);
  const list = compact ? data?.matches.slice(0, 8) : data?.matches;
  return (
    <View style={{ gap: 12 }}>
      <Field
        label={compact ? "Buscar paciente" : "Filtrar"}
        placeholder="Nombre, DNI, email o celular"
        value={q}
        onChangeText={setQ}
        autoCorrect={false}
        returnKeyType="search"
      />
      {!!error && <ErrorText>{error}</ErrorText>}
      {path && !data && !error && <Loading />}
      {data && !compact && (
        <T v="small" muted>
          {data.count} {data.count === 1 ? "paciente" : "pacientes"}
          {data.shown < data.count ? ` · se muestran ${data.shown}` : ""}
        </T>
      )}
      {data && data.matches.length === 0 && <Empty>No hay pacientes con ese dato.</Empty>}
      {list?.map((p) => (
        <Card key={p.patientId} onPress={() => onPick(p)} style={{ gap: 2 }}>
          <T v="body">{p.fullName}</T>
          <T v="small" muted numberOfLines={1}>
            {["DNI " + p.dni, p.coverage, p.lastVisit ? `último turno ${p.lastVisit}` : ""].filter(Boolean).join(" · ")}
          </T>
        </Card>
      ))}
    </View>
  );
}

export function Pacientes({
  open,
  onOpen,
  onConsult,
}: {
  open: string | null;
  onOpen: (id: string | null) => void;
  onConsult: (patientId: string) => void;
}) {
  if (open) return <Ficha id={open} onBack={() => onOpen(null)} onConsult={() => onConsult(open)} />;
  return (
    <Screen>
      <T v="title">Pacientes</T>
      <PatientSearch onPick={(p) => onOpen(p.patientId)} />
    </Screen>
  );
}

function Ficha({ id, onBack, onConsult }: { id: string; onBack: () => void; onConsult: () => void }) {
  const ficha = useFetch<{ patient: PatientFicha }>(`/api/patients/${id}`);
  const hc = useFetch<{ visits: SignedVisit[] }>(`/api/patients/${id}/consultations`);
  const [openVisit, setOpenVisit] = useState<string | null>(null);
  const p = ficha.data?.patient;
  return (
    <Screen onRefresh={() => Promise.all([ficha.reload(), hc.reload()])}>
      <Pressable onPress={onBack} hitSlop={10}>
        <T v="small" muted>
          ‹ Pacientes
        </T>
      </Pressable>
      {!!ficha.error && <ErrorText>{ficha.error}</ErrorText>}
      {!p && !ficha.error && <Loading />}
      {p && (
        <>
          <View style={{ gap: 4 }}>
            <T v="title">{p.fullName}</T>
            <T v="small" muted>
              {["DNI " + p.dni, p.dateOfBirth ? `nac. ${dateShort(p.dateOfBirth)}` : "", p.coverage].filter(Boolean).join(" · ")}
            </T>
            <T v="small" muted>
              {[p.phone, p.email].filter(Boolean).join(" · ")}
            </T>
          </View>
          <Button title="Abrir consulta" onPress={onConsult} />
          <Card>
            <Row style={{ flexWrap: "wrap" }}>
              <Pill tone={p.allergies.length ? "warn" : "muted"}>
                {p.allergies.length ? `Alergia: ${p.allergies.join(", ")}` : "Sin alergias conocidas"}
              </Pill>
            </Row>
            {p.activeConditions.length > 0 && (
              <T v="small">
                <T v="small" muted>
                  Condiciones:{" "}
                </T>
                {p.activeConditions.join(", ")}
              </T>
            )}
            {p.medications.length > 0 && (
              <T v="small">
                <T v="small" muted>
                  Medicación:{" "}
                </T>
                {p.medications.map((m) => `${m.name} ${m.dose}${m.chronic ? " (crónica)" : ""}`).join(" · ")}
              </T>
            )}
            {!!p.notes && (
              <T v="small" muted>
                {p.notes}
              </T>
            )}
          </Card>
        </>
      )}
      <Section title="Historia clínica">
        {!!hc.error && <ErrorText>{hc.error}</ErrorText>}
        {!hc.data && !hc.error && <Loading />}
        {hc.data && hc.data.visits.length === 0 && <Empty>Todavía no firmaste consultas con este paciente.</Empty>}
        {hc.data?.visits.map((v) => {
          const expanded = openVisit === v.id;
          return (
            <Card key={v.id} onPress={() => setOpenVisit(expanded ? null : v.id)}>
              <Row style={{ justifyContent: "space-between" }}>
                <T v="body">{v.reason}</T>
                <T v="small" muted>
                  {dateShort(v.signedAt.slice(0, 10))}
                </T>
              </Row>
              {!!v.note?.diagnostico && (
                <T v="small" muted numberOfLines={expanded ? undefined : 1}>
                  {v.note.diagnostico}
                </T>
              )}
              {expanded && v.note && (
                <View style={{ gap: 8, marginTop: 4 }}>
                  {(
                    [
                      ["Motivo", v.note.motivo],
                      ["Subjetivo", v.note.subjetivo],
                      ["Antecedentes", v.note.antecedentes],
                      ["Examen físico", v.note.examen],
                      ["Plan", v.note.plan],
                    ] as const
                  )
                    .filter(([, x]) => x)
                    .map(([label, x]) => (
                      <View key={label}>
                        <T v="label">{label}</T>
                        <T v="small">{x}</T>
                      </View>
                    ))}
                  {v.executed.length > 0 && (
                    <View>
                      <T v="label">Se hizo</T>
                      {v.executed.map((e) => (
                        <T key={e} v="small">
                          ✓ {e}
                        </T>
                      ))}
                    </View>
                  )}
                </View>
              )}
            </Card>
          );
        })}
      </Section>
    </Screen>
  );
}
