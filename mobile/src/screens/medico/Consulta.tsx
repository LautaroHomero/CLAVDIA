// Consulta asistida desde el teléfono: el mismo flujo que la web (src/app/consulta/consulta-view.tsx).
//   idle → rec ⇄ paused → writing → review → signing → signed
// El teléfono graba por tramos, el servidor transcribe (Whisper) y redacta la nota (Haiku).
// Nada se ejecuta hasta "Firmar": recetas, órdenes y mensajes los manda el servidor al firmar.

import { useKeepAwake } from "expo-keep-awake";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, TextInput, View } from "react-native";
import { api, ApiError } from "../../api";
import { dateShort, firstName } from "../../format";
import { useChunkedRecorder } from "../../recorder";
import { useSession } from "../../session";
import type { ClinicalNote, ConsultationView, MedicoAgenda, Proposal, RxAlert, TranscriptSegment } from "../../types";
import { Button, Card, Empty, ErrorText, Loading, Pill, Row, Screen, Section, T, useTheme } from "../../ui";
import { useFetch } from "../../use-fetch";
import { PatientSearch } from "./Pacientes";

export type ConsultaTarget = { appointmentId: string } | { patientId: string };

type Phase = "idle" | "rec" | "paused" | "writing" | "review" | "signing" | "signed";
type NoteKey = Exclude<keyof ClinicalNote, "considerar" | "sugerencias">;

const NOTE_SECTIONS: { key: NoteKey; label: string; optional?: boolean }[] = [
  { key: "motivo", label: "Motivo de consulta" },
  { key: "subjetivo", label: "Subjetivo" },
  { key: "antecedentes", label: "Antecedentes", optional: true },
  { key: "examen", label: "Examen físico" },
  { key: "diagnostico", label: "Diagnóstico · CIE-10 sugerido, verificalo", optional: true },
  { key: "plan", label: "Plan" },
];
const sectionsOf = (n: ClinicalNote) => NOTE_SECTIONS.filter((s) => !s.optional || typeof n[s.key] === "string");

const KIND_LABEL: Record<Proposal["kind"], string> = {
  rx: "Receta",
  lab: "Orden",
  turno: "Turno",
  msg: "Mensaje",
  ficha: "Ficha",
  deriv: "Interconsulta",
};
const SUGGESTION_LABEL = { diagnostico: "Diagnóstico", pregunta: "Preguntar", estudio: "Estudio", interconsulta: "Interconsulta" };
const INTAKE_LABEL: Record<string, string> = {
  motivo: "Por qué viene",
  sintomas: "Qué siente",
  desde: "Desde cuándo",
  medicacion: "Qué toma",
  estudios: "Estudios",
  preguntas: "Quiere preguntar",
};

const fmtTimer = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

/** Pestaña Consulta: elegir a quién se atiende, o la consulta abierta. */
export function Consulta({ target, onTarget }: { target: ConsultaTarget | null; onTarget: (t: ConsultaTarget | null) => void }) {
  const [view, setView] = useState<ConsultationView | null>(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (!target) {
      setView(null);
      return;
    }
    let alive = true;
    setOpening(true);
    setError("");
    api<ConsultationView>("/api/consultations", { method: "POST", body: target })
      .then((v) => alive && setView(v))
      .catch((e: Error) => alive && (setError(e.message), onTarget(null)))
      .finally(() => alive && setOpening(false));
    return () => {
      alive = false;
    };
  }, [target, onTarget]);

  if (target && !view) return <Screen>{error ? <ErrorText>{error}</ErrorText> : <Loading />}</Screen>;
  if (!view) return <Picker busy={opening} error={error} onPick={onTarget} />;
  return <Session key={view.consultation.id} view={view} onClose={() => onTarget(null)} />;
}

// ---------------------------------------------------------------------------
// Elegir a quién se atiende
// ---------------------------------------------------------------------------

function Picker({ busy, error, onPick }: { busy: boolean; error: string; onPick: (t: ConsultaTarget) => void }) {
  const { actor } = useSession();
  const { data } = useFetch<MedicoAgenda>("/api/agenda", 20_000);
  const list = data
    ? [
        ...(data.inAttention ? [{ ...data.inAttention, tag: "En atención" }] : []),
        ...(data.next ? [{ ...data.next, tag: "Próximo" }] : []),
        ...data.upcoming.map((u) => ({ ...u, tag: "" })),
      ]
    : [];
  return (
    <Screen>
      <View style={{ gap: 6 }}>
        <T v="title">{firstName(actor?.name ?? "")}, ¿con quién arrancás?</T>
        <T v="small" muted>
          Elegí el turno y hablá normalmente con el paciente. Klavdia transcribe y redacta la nota; vos revisás y firmás.
          Nada se envía sin tu firma.
        </T>
      </View>
      {!data && <Loading />}
      {data && list.length === 0 && <Empty>No quedan turnos hoy. Podés abrir una consulta sin turno.</Empty>}
      {list.length > 0 && (
        <Card style={{ gap: 14 }}>
          {list.map((e) => (
            <Row key={e.appointmentId}>
              <T v="body" style={{ width: 48, fontVariant: ["tabular-nums"] }}>
                {e.scheduled}
              </T>
              <View style={{ flex: 1 }}>
                <T v="body" numberOfLines={1}>
                  {e.patientName}
                </T>
                <T v="small" muted numberOfLines={1}>
                  {e.tag ? `${e.tag} · ` : ""}
                  {e.reason}
                </T>
              </View>
              <Button
                title="Abrir"
                kind={e.tag ? "primary" : "ghost"}
                disabled={busy}
                onPress={() => onPick({ appointmentId: e.appointmentId })}
                style={{ height: 38 }}
              />
            </Row>
          ))}
        </Card>
      )}
      <Section title="Consulta sin turno">
        <PatientSearch compact onPick={(p) => onPick({ patientId: p.patientId })} />
      </Section>
      {!!error && <ErrorText>{error}</ErrorText>}
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// La consulta
// ---------------------------------------------------------------------------

function KeepAwake() {
  useKeepAwake("consulta");
  return null;
}

function Session({ view, onClose }: { view: ConsultationView; onClose: () => void }) {
  const t = useTheme();
  const { actor } = useSession();
  const c = view.consultation;
  const [phase, setPhase] = useState<Phase>(c.status === "signed" ? "signed" : c.note ? "review" : "idle");
  const [lines, setLines] = useState<TranscriptSegment[]>(c.transcript);
  const [seconds, setSeconds] = useState(c.durationSeconds);
  const [note, setNote] = useState<ClinicalNote | null>(c.note);
  const [proposals, setProposals] = useState<Proposal[]>(c.proposals);
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(c.proposals.map((p) => [p.id, p.kind !== "msg"])),
  );
  const [ack, setAck] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<string[]>(c.status === "signed" ? c.executed : []);
  const [failed, setFailed] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(c.transcript.length > 0);
  const [manual, setManual] = useState("");

  const serverStt = view.stt === "server";
  const secondsRef = useRef(seconds);
  secondsRef.current = seconds;
  const recorder = useChunkedRecorder({
    consultationId: c.id,
    firstBlock: c.transcript.reduce((max, l) => {
      const m = /^b(\d+)-/.exec(l.voice ?? "");
      return m ? Math.max(max, Number(m[1]) + 1) : max;
    }, 0),
    elapsed: () => secondsRef.current,
    onSegments: (segs) => setLines((l) => [...l, ...segs]),
  });
  const rec = phase === "rec";

  useEffect(() => {
    if (!rec) return;
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [rec]);

  const pauseRec = useCallback(() => {
    void recorder.stop();
    setPhase("paused");
  }, [recorder]);

  // Si el teléfono se bloquea o se cambia de app, se pausa (sin grabación en segundo plano).
  useEffect(() => {
    if (!rec) return;
    const sub = AppState.addEventListener("change", (s) => s !== "active" && pauseRec());
    return () => sub.remove();
  }, [rec, pauseRec]);

  function startRec() {
    setError(null);
    void recorder.start();
    setPhase("rec");
  }
  useEffect(() => {
    if (recorder.error && phase === "rec" && !recorder.recording) setPhase("paused");
  }, [recorder.error, recorder.recording, phase]);

  function addManual() {
    const text = manual.trim();
    if (!text) return;
    setLines((l) => [...l, { speaker: "?", text }]);
    setManual("");
    if (phase === "idle") setPhase("paused");
  }

  const linesRef = useRef(lines);
  linesRef.current = lines;

  async function finish() {
    setPhase("writing");
    setError(null);
    await recorder.stop(); // espera a que se transcriba el último tramo
    try {
      const segments = linesRef.current.map(({ text, voice }) => ({ text, voice }));
      const j = await api<{ transcript: TranscriptSegment[]; note: ClinicalNote; proposals: Proposal[]; notice?: string }>(
        `/api/consultations/${c.id}/note`,
        { method: "POST", body: { segments, durationSeconds: seconds } },
      );
      setLines(j.transcript);
      setProposals(j.proposals);
      setSelected(Object.fromEntries(j.proposals.map((p) => [p.id, p.kind !== "msg"])));
      setNote(j.note);
      if (j.notice) setError(j.notice);
      setPhase("review");
    } catch (e) {
      setError((e as Error).message);
      setPhase("paused");
    }
  }

  async function sign() {
    if (!note) return;
    setPhase("signing");
    setError(null);
    try {
      const j = await api<{ done: string[]; failed?: string[] }>(`/api/consultations/${c.id}/sign`, {
        method: "POST",
        body: {
          note,
          selected: Object.keys(selected).filter((k) => selected[k]),
          acknowledged: Object.keys(ack).filter((k) => ack[k]),
        },
      });
      setDone(j.done);
      setFailed(j.failed ?? []);
      setPhase("signed");
    } catch (e) {
      // El servidor encontró alertas de receta (pudo cambiar la ficha): se muestran en cada receta.
      const rxAlerts = e instanceof ApiError && e.status === 409 ? e.data?.rxAlerts : undefined;
      if (Array.isArray(rxAlerts)) {
        const byId = new Map((rxAlerts as { id: string; alerts: RxAlert[] }[]).map((x) => [x.id, x.alerts]));
        setProposals((ps) => ps.map((p) => (p.kind === "rx" && byId.has(p.id) ? { ...p, alerts: byId.get(p.id) } : p)));
      }
      setError((e as Error).message);
      setPhase("review");
    }
  }

  const canFinish = (rec || phase === "paused") && (lines.length > 0 || rec);
  const sel = proposals.filter((p) => selected[p.id] && !(p.kind === "turno" && !p.slotId));
  const needsAck = sel.some((p) => p.kind === "rx" && p.alerts?.length && !ack[p.id]);
  const p = view.patient;
  const recording = phase === "idle" || phase === "rec" || phase === "paused";

  return (
    <Screen>
      {rec && <KeepAwake />}
      <Row style={{ justifyContent: "space-between" }}>
        <T v="label">Consulta · {actor?.activeOrg?.specialty ?? actor?.name}</T>
        <Pressable onPress={onClose} hitSlop={10} disabled={phase === "writing" || phase === "signing" || rec}>
          <T v="small" muted>
            {phase === "signed" ? "Nueva consulta" : "Salir"}
          </T>
        </Pressable>
      </Row>

      <Card>
        <T v="h2">{p?.fullName ?? "Paciente"}</T>
        <T v="small" muted>
          {[p ? `${p.age} años` : "", p?.coverage, view.appointment ? `Turno ${view.appointment.time} · ${view.appointment.reason}` : ""]
            .filter(Boolean)
            .join(" · ")}
        </T>
        <Row style={{ flexWrap: "wrap" }}>
          <Pill tone={p?.allergies.length ? "warn" : "muted"}>
            {p?.allergies.length ? `Alergia: ${p.allergies.join(", ")}` : "Sin alergias conocidas"}
          </Pill>
        </Row>
        {!!p?.medications.length && (
          <T v="small" muted>
            {p.medications.join(" · ")}
          </T>
        )}
      </Card>

      {recording && (
        <View style={{ alignItems: "center", gap: 10, paddingVertical: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={rec ? "Pausar" : "Empezar a grabar"}
            disabled={!consent || !serverStt}
            onPress={() => (rec ? pauseRec() : startRec())}
            style={({ pressed }) => [
              st.orb,
              { borderColor: rec ? t.fg : t.border, backgroundColor: rec ? t.surface : "transparent" },
              (!consent || !serverStt) && { opacity: 0.4 },
              pressed && { opacity: 0.7 },
            ]}
          >
            <MicGlyph color={rec ? t.fg : t.muted} />
          </Pressable>
          <T v="title" style={{ fontVariant: ["tabular-nums"] }}>
            {fmtTimer(seconds)}
          </T>
          <T v="small" muted>
            {rec
              ? recorder.pending > 0
                ? "Escuchando · transcribiendo…"
                : "Escuchando · el texto aparece en cada pausa"
              : phase === "paused"
                ? "En pausa"
                : "Tocá el micrófono para empezar"}
          </T>
          <Row style={{ gap: 10 }}>
            <Button
              kind="ghost"
              title={rec ? "Pausar" : phase === "paused" ? "Continuar" : "Grabar"}
              disabled={!consent || !serverStt}
              onPress={() => (rec ? pauseRec() : startRec())}
            />
            <Button title="Finalizar" disabled={!canFinish} onPress={finish} />
          </Row>
          {!consent && (
            <Check checked={consent} onChange={setConsent}>
              El paciente sabe que la consulta se transcribe para armar la nota clínica.
            </Check>
          )}
          {!serverStt && (
            <T v="small" muted style={{ textAlign: "center" }}>
              La transcripción no está activada en el servidor. Podés escribir lo conversado abajo.
            </T>
          )}
          {!!recorder.error && <ErrorText>{recorder.error}</ErrorText>}
        </View>
      )}

      {phase === "writing" && (
        <Card style={{ alignItems: "center" }}>
          <Loading />
          <T v="small" muted>
            {recorder.pending > 0 ? "Transcribiendo el último tramo…" : "Klavdia está redactando la nota…"}
          </T>
        </Card>
      )}

      {phase === "signed" && (
        <Card>
          <T v="h2">Consulta cerrada</T>
          <T v="small" muted>
            Firmada por {actor?.name}
          </T>
          {done.map((d) => (
            <T key={d} v="body">
              ✓ {d}
            </T>
          ))}
          {failed.map((f) => (
            <T key={f} v="small" color={t.warn}>
              ! {f}
            </T>
          ))}
        </Card>
      )}

      {(recording || phase === "writing") && (
        <Section title="Transcripción">
          <Card style={{ gap: 10 }}>
            {lines.length === 0 && (
              <T v="small" muted>
                Hablá normalmente con el paciente. El texto aparece acá.
              </T>
            )}
            {lines.map((l, i) => (
              <Row key={i} style={{ alignItems: "flex-start" }}>
                <T v="label" style={{ width: 62, paddingTop: 3 }} color={l.speaker === "medico" ? t.fg : t.muted}>
                  {l.speaker === "medico" ? "Médico" : l.speaker === "paciente" ? "Paciente" : "···"}
                </T>
                <T v="body" style={{ flex: 1 }}>
                  {l.text}
                </T>
              </Row>
            ))}
            {(phase === "idle" || phase === "paused") && (
              <Row>
                <TextInput
                  value={manual}
                  onChangeText={setManual}
                  onSubmitEditing={addManual}
                  placeholder="Agregar una línea a mano…"
                  placeholderTextColor={t.muted}
                  style={[st.manual, { color: t.fg, borderColor: t.border }]}
                />
                <Button kind="ghost" title="Agregar" disabled={!manual.trim()} onPress={addManual} style={{ height: 40 }} />
              </Row>
            )}
          </Card>
        </Section>
      )}

      {!note && view.intake && Object.values(view.intake).some(Boolean) && (
        <Section title="Pre-consulta del paciente">
          <Card>
            {Object.entries(view.intake)
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <T key={k} v="small">
                  <T v="small" muted>
                    {INTAKE_LABEL[k] ?? k}:{" "}
                  </T>
                  {v}
                </T>
              ))}
          </Card>
        </Section>
      )}

      {!note && (view.history.visits.length > 0 || view.history.labs.length > 0) && (
        <Section title="Antecedentes">
          <Card style={{ gap: 12 }}>
            {view.history.visits.map((v, i) => (
              <View key={`v${i}`}>
                <T v="small" muted>
                  {dateShort(v.date)} · {v.who}
                </T>
                <T v="small">{[v.motivo, v.diagnostico, v.plan].filter(Boolean).join(" · ") || "—"}</T>
              </View>
            ))}
            {view.history.labs.map((l, i) => (
              <View key={`l${i}`}>
                <T v="small" muted>
                  {dateShort(l.date)} · {l.panel}
                </T>
                <T v="small">{l.reviewed ? l.summary : "Pendiente de revisión"}</T>
              </View>
            ))}
          </Card>
        </Section>
      )}

      {note && (
        <Section title={phase === "signed" ? "Nota clínica" : "Nota clínica · revisá y editá antes de firmar"}>
          <Card style={{ gap: 14 }}>
            {sectionsOf(note).map((s) => (
              <View key={s.key} style={{ gap: 4 }}>
                <T v="label">{s.label}</T>
                {phase === "review" ? (
                  <TextInput
                    multiline
                    value={note[s.key] ?? ""}
                    onChangeText={(v) => setNote((n) => (n ? { ...n, [s.key]: v } : n))}
                    style={[st.noteInput, { color: t.fg, borderColor: t.border }]}
                  />
                ) : (
                  <T v="body">{note[s.key] || "—"}</T>
                )}
              </View>
            ))}
          </Card>
        </Section>
      )}

      {note && phase !== "signed" && !!note.considerar?.length && (
        <Section title="A tener en cuenta">
          <Card>
            {note.considerar.map((x) => (
              <T key={x} v="small">
                ! {x}
              </T>
            ))}
            <T v="small" muted>
              Surgió de lo conversado o de la historia. No va en la nota.
            </T>
          </Card>
        </Section>
      )}

      {note && phase !== "signed" && !!note.sugerencias?.length && (
        <Section title="Ideas de la IA para considerar">
          <Card style={{ gap: 10 }}>
            {note.sugerencias.map((sg) => (
              <View key={sg.texto}>
                <T v="small">
                  <T v="label">{SUGGESTION_LABEL[sg.tipo]} </T>
                  {sg.texto}
                </T>
                <T v="small" muted>
                  {sg.fundamento}
                </T>
              </View>
            ))}
            <T v="small" muted>
              Son ideas, no indicaciones. No van en la nota ni las ve el paciente.
            </T>
          </Card>
        </Section>
      )}

      {note && (phase === "review" || phase === "signing") && (
        <Section title="Acciones detectadas">
          {proposals.length === 0 ? (
            <Empty>No se detectaron recetas, estudios ni controles en lo conversado.</Empty>
          ) : (
            <Card style={{ gap: 14 }}>
              {proposals.map((a) => {
                const blocked = a.kind === "turno" && !a.slotId;
                const on = Boolean(selected[a.id]) && !blocked;
                const alerts = a.kind === "rx" ? (a.alerts ?? []) : [];
                return (
                  <View key={a.id} style={{ gap: 6 }}>
                    <Check
                      checked={on}
                      disabled={phase !== "review" || blocked}
                      onChange={(v) => setSelected((s) => ({ ...s, [a.id]: v }))}
                    >
                      <T v="body" muted={!on}>
                        {a.title}
                      </T>
                      {"\n"}
                      <T v="small" muted>
                        {KIND_LABEL[a.kind]} · {a.detail}
                      </T>
                      {a.kind === "msg" && on ? (
                        <T v="small">
                          {"\n"}«{a.body}»
                        </T>
                      ) : null}
                      {a.kind === "deriv" && on ? (
                        <T v="small">
                          {"\n"}Para el colega: {a.summary}
                        </T>
                      ) : null}
                    </Check>
                    {on && alerts.length > 0 && (
                      <View style={[st.alert, { borderColor: t.warn }]}>
                        {alerts.map((al) => (
                          <T key={al.message} v="small" color={t.warn}>
                            {al.kind === "alergia" ? "Alergia" : "Interacción"}
                            {al.severity === "alta" ? " · grave" : ""}: {al.message}
                          </T>
                        ))}
                        <Check checked={Boolean(ack[a.id])} disabled={phase !== "review"} onChange={(v) => setAck((k) => ({ ...k, [a.id]: v }))}>
                          Lo revisé: emitir la receta igual
                        </Check>
                      </View>
                    )}
                  </View>
                );
              })}
            </Card>
          )}
        </Section>
      )}

      {!!error && <ErrorText>{error}</ErrorText>}

      {note && (phase === "review" || phase === "signing") && (
        <View style={{ gap: 6 }}>
          <Button
            title={needsAck ? "Revisá las alertas" : `Firmar y enviar · ${sel.length} ${sel.length === 1 ? "acción" : "acciones"}`}
            disabled={needsAck}
            loading={phase === "signing"}
            onPress={sign}
          />
          <T v="small" muted style={{ textAlign: "center" }}>
            Todo queda en la historia clínica.
          </T>
        </View>
      )}
    </Screen>
  );
}

/** Casilla con texto (sin librería). */
function Check({
  checked,
  onChange,
  disabled,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}
    >
      <View style={[st.box, { borderColor: checked ? t.accent : t.muted, backgroundColor: checked ? t.accent : "transparent" }]}>
        {checked && <T v="small" color={t.onAccent} style={{ fontWeight: "700", lineHeight: 16 }}>✓</T>}
      </View>
      <T v="small" style={{ flex: 1 }}>
        {children}
      </T>
    </Pressable>
  );
}

/** Micrófono dibujado con vistas (la app no lleva librería de íconos). */
function MicGlyph({ color }: { color: string }) {
  return (
    <View style={{ alignItems: "center" }}>
      <View style={{ width: 22, height: 34, borderRadius: 11, borderWidth: 2.5, borderColor: color }} />
      <View
        style={{
          width: 34,
          height: 18,
          marginTop: -10,
          borderBottomLeftRadius: 17,
          borderBottomRightRadius: 17,
          borderWidth: 2.5,
          borderTopWidth: 0,
          borderColor: color,
        }}
      />
      <View style={{ width: 2.5, height: 8, backgroundColor: color }} />
    </View>
  );
}

const st = StyleSheet.create({
  orb: { width: 132, height: 132, borderRadius: 66, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  manual: { flex: 1, height: 40, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, fontSize: 14 },
  noteInput: { borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 15, minHeight: 44, textAlignVertical: "top" },
  box: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, alignItems: "center", justifyContent: "center", marginTop: 1 },
  alert: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 6, marginLeft: 30 },
});
