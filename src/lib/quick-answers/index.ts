import { listPendingRequests } from "@/lib/approvals/registry";
import {
  buildDayReport,
  earlierOpeningToday,
  getAppointmentsForPatient,
  getOrganization,
  getPatient,
  getProvider,
  listPatientNotices,
  listProviders,
  patientNextAppointment,
  providerAgenda,
  providerAppointments,
} from "@/lib/db/repo";
import { buildPatientBriefing } from "@/lib/domain/briefing";
import { todayIso, tomorrowIso } from "@/lib/domain/clock";
import type { Actor, Appointment } from "@/lib/domain/types";

/*
 * Respuestas directas, sin IA.
 *
 * Las consultas típicas de SOLO LECTURA ("¿cómo es mi agenda hoy?", "¿qué
 * tengo pendiente?", "¿cuánto se recaudó?") se contestan desde la base, sin
 * arrancar el agente: no gastan tokens y responden al instante.
 *
 * Regla de seguridad del matcher: el mensaje entero tiene que estar hecho de
 * palabras de relleno + el vocabulario de UNA intención. Si sobra cualquier
 * palabra (un nombre, "cancelá", "renová", "del Dr. Sosa"…), no es una consulta
 * típica y va al agente como siempre. Nada de esto modifica datos, y el
 * scoping por rol / organización es el mismo que el de los endpoints REST.
 */

type Intent = "agenda" | "proximo" | "pendientes" | "caja" | "demora" | "consultorio";
type Day = "hoy" | "manana";

const FILLER = new Set(
  (
    "decime deci contame conta mostrame mostra pasame pasa dame traeme quiero queria saber ver podes podrias " +
    "me nos por favor porfa che hola buen buenos dia dias tarde tardes noche noches gracias " +
    "que cual cuales como cuantos cuantas cuanto es son esta estan viene vienen va van tengo tenemos tiene hay " +
    "mi mis la las el los lo de del para a al en y o un una todo todos todas hoy manana resumen"
  ).split(" "),
);

const VOCAB: Record<Intent, string[]> = {
  agenda: ["agenda", "turnos", "turno", "pacientes", "paciente", "citas", "consultas", "atender", "atiendo", "dia"],
  proximo: ["proximo", "siguiente", "sigue", "paciente", "turno", "toca", "quien", "ahora"],
  pendientes: ["pendiente", "pendientes", "aprobar", "aprobacion", "aprobaciones", "bandeja", "pedidos", "pedido", "revisar"],
  caja: ["caja", "recaudado", "recaudacion", "recaude", "recaudamos", "cobrado", "cobre", "cobramos", "facturado", "plata", "ingresos", "llevamos", "llevo"],
  demora: ["demora", "demorado", "demorada", "atrasado", "atrasada", "retraso", "atraso", "horario", "llamar", "falta"],
  consultorio: ["direccion", "donde", "queda", "horarios", "telefono", "consultorio", "ubicacion", "atienden"],
};

/** Palabras que dan la intención (al menos una tiene que aparecer). */
const CORE: Record<Intent, string[]> = {
  agenda: ["agenda", "turnos", "turno", "pacientes", "citas", "consultas", "atender", "atiendo"],
  proximo: ["proximo", "siguiente", "sigue", "toca"],
  pendientes: ["pendiente", "pendientes", "aprobar", "aprobacion", "aprobaciones", "bandeja"],
  caja: ["caja", "recaudado", "recaudacion", "recaude", "recaudamos", "cobrado", "cobre", "cobramos", "facturado", "ingresos"],
  demora: ["demora", "demorado", "demorada", "atrasado", "atrasada", "retraso", "atraso"],
  consultorio: ["direccion", "donde", "telefono", "horarios", "ubicacion"],
};

const ROLE_INTENTS: Record<Actor["role"], Intent[]> = {
  medico: ["proximo", "pendientes", "caja", "demora", "consultorio", "agenda"],
  recepcion: ["pendientes", "caja", "demora", "consultorio", "agenda"],
  paciente: ["demora", "consultorio", "agenda"],
};

function normalize(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function matchQuickIntent(text: string, role: Actor["role"]): { intent: Intent; day: Day } | null {
  if (text.length > 120) return null;
  const words = normalize(text);
  if (!words.length || words.length > 14) return null;
  const day: Day = words.includes("manana") ? "manana" : "hoy";
  for (const intent of ROLE_INTENTS[role]) {
    const vocab = new Set(VOCAB[intent]);
    const hasCore = words.some((w) => CORE[intent].includes(w));
    const allKnown = words.every((w) => FILLER.has(w) || vocab.has(w));
    if (hasCore && allKnown) return { intent, day };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Respuestas
// ---------------------------------------------------------------------------

const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;
const dayOf = (d: Day) => (d === "hoy" ? todayIso() : tomorrowIso());
const dayLabel = (d: Day) => {
  const s = new Date(`${dayOf(d)}T12:00:00`).toLocaleDateString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return `${d === "hoy" ? "Hoy" : "Mañana"}, ${s}`;
};
const STATUS: Record<Appointment["status"], string> = {
  scheduled: "",
  "in-progress": "en atención",
  completed: "atendido",
  cancelled: "cancelado",
  "no-show": "ausente",
  left: "se fue",
};

async function agendaLines(providerId: string, d: Day, withProvider = false): Promise<string[]> {
  const date = dayOf(d);
  const appts = (await providerAppointments(providerId)).filter(
    (a) => a.start.slice(0, 10) === date && a.status !== "cancelled",
  );
  const live = d === "hoy" ? await providerAgenda(providerId, date) : null;
  const prov = withProvider ? await getProvider(providerId) : undefined;
  return Promise.all(
    appts.map(async (a) => {
      const patient = await getPatient(a.patientId);
      const entry = live && [live.inAttention, live.next, ...live.upcoming].find((e) => e?.appointmentId === a.id);
      const est = entry && entry.estimated !== entry.scheduled ? ` → ~${entry.estimated}` : "";
      const st = STATUS[a.status];
      return `- ${a.start.slice(11, 16)}${est} · **${patient?.fullName ?? a.patientId}** · ${a.reason}${
        prov ? ` · ${prov.name}` : ""
      }${st ? ` — ${st}` : ""}`;
    }),
  );
}

function runningLine(a: Awaited<ReturnType<typeof providerAgenda>>): string {
  if (a.running === "atrasada") return `La agenda viene **+${a.offsetMinutes} min** atrasada.`;
  if (a.running === "adelantada") return `La agenda viene adelantada (${a.offsetMinutes} min).`;
  return "La agenda viene en horario.";
}

async function answerStaff(actor: Actor, intent: Intent, day: Day): Promise<string | null> {
  const org = actor.activeOrg;
  if (!org) return null;
  const pid = actor.role === "medico" ? org.providerId : undefined;

  switch (intent) {
    case "agenda": {
      if (pid) {
        const lines = await agendaLines(pid, day);
        if (!lines.length) return `**${dayLabel(day)}** no tenés turnos en ${org.name}.`;
        const extra = day === "hoy" ? `\n\n${runningLine(await providerAgenda(pid, todayIso()))}` : "";
        return `**${dayLabel(day)}** · ${lines.length} ${lines.length === 1 ? "turno" : "turnos"}\n\n${lines.join("\n")}${extra}`;
      }
      const providers = await listProviders(org.id, { activeOnly: true });
      const blocks: string[] = [];
      let total = 0;
      for (const p of providers) {
        const lines = await agendaLines(p.id, day);
        if (!lines.length) continue;
        total += lines.length;
        blocks.push(`**${p.name}** · ${p.specialty}\n${lines.join("\n")}`);
      }
      if (!total) return `**${dayLabel(day)}** no hay turnos en ${org.name}.`;
      return `**${dayLabel(day)}** · ${total} turnos en ${org.name}\n\n${blocks.join("\n\n")}`;
    }
    case "proximo": {
      if (!pid) return null;
      const a = await providerAgenda(pid, todayIso());
      const target = a.inAttention ?? a.next;
      if (!target) return "No quedan pacientes en tu agenda de hoy.";
      const b = await buildPatientBriefing(target.patientId, org.id);
      const head = a.inAttention
        ? `Estás atendiendo a **${target.patientName}** (desde las ${target.scheduled}).`
        : `Tu próximo paciente es **${target.patientName}** · ${target.reason} · ${target.scheduled}${
            target.estimated !== target.scheduled ? ` → ~${target.estimated}` : ""
          }${target.isBirthday ? " · **cumple años hoy**" : ""}.`;
      return `${head}\n\n${b.summary
        .split("\n")
        .map((l) => `- ${l}`)
        .join("\n")}\n\n${runningLine(a)}`;
    }
    case "pendientes": {
      const pending = await listPendingRequests(org.id);
      if (!pending.length) return "No hay pedidos pendientes de aprobación ni aclaraciones abiertas.";
      const lines = pending.map(
        (r) =>
          `- **${r.action}**${r.patientName ? ` · ${r.patientName}` : ""}${r.riskLevel ? ` · riesgo ${r.riskLevel}` : ""}${
            r.requestedBy ? ` · pidió ${r.requestedBy}` : ""
          }`,
      );
      return `Hay **${pending.length}** ${pending.length === 1 ? "pedido pendiente" : "pedidos pendientes"}:\n\n${lines.join(
        "\n",
      )}\n\nSe resuelven desde **Aprobaciones** .`;
    }
    case "caja": {
      const r = await buildDayReport(org.id, todayIso(), pid);
      const pending = r.providers.reduce((a, p) => a + p.stillScheduled, 0);
      const per = pid
        ? ""
        : `\n\n${r.providers
            .filter((p) => p.attendedCount || p.stillScheduled)
            .map((p) => `- ${p.providerName}: ${p.attendedCount} atendidos · ${ars(p.revenue)}`)
            .join("\n")}`;
      return `**Caja de hoy**${pid ? " (lo tuyo)" : ` · ${org.name}`}: **${ars(r.clinicRevenue)}** con ${r.totalAttended} ${
        r.totalAttended === 1 ? "atendido" : "atendidos"
      } y ${pending} ${pending === 1 ? "turno pendiente" : "turnos pendientes"}.${
        r.unsettledCount ? ` Ojo: ${r.unsettledCount} ${r.unsettledCount === 1 ? "atendido sin cobrar" : "atendidos sin cobrar"}.` : ""
      }${per}`;
    }
    case "demora": {
      const providers = pid ? [pid] : (await listProviders(org.id, { activeOnly: true })).map((p) => p.id);
      const lines: string[] = [];
      for (const id of providers) {
        const a = await providerAgenda(id, todayIso());
        if (!a.inAttention && !a.next) continue;
        lines.push(pid ? runningLine(a) : `- **${a.providerName}**: ${runningLine(a).replace(/^La agenda viene /, "")}`);
      }
      if (!lines.length) return "No quedan turnos hoy, así que no hay demora.";
      return pid ? lines[0] : `Cómo vienen las agendas hoy:\n\n${lines.join("\n")}`;
    }
    case "consultorio":
      return clinicInfo([org.id]);
  }
}

async function clinicInfo(orgIds: string[]): Promise<string | null> {
  if (!orgIds.length) return null;
  const blocks = await Promise.all(
    orgIds.map(async (id) => {
      const [o, provs] = await Promise.all([getOrganization(id), listProviders(id, { activeOnly: true })]);
      if (!o) return "";
      return [
        `**${o.name}**`,
        `- Dirección: ${[o.address, o.city].filter(Boolean).join(", ") || "sin cargar"}`,
        `- Horarios: ${o.hours}`,
        `- Teléfono: ${o.phone || "sin cargar"}`,
        provs.length ? `- Profesionales: ${provs.map((p) => `${p.name} (${p.specialty})`).join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    }),
  );
  return blocks.filter(Boolean).join("\n\n");
}

async function answerPatient(actor: Actor, intent: Intent): Promise<string | null> {
  const pid = actor.patientId;
  if (!pid) return null;
  const orgIds = actor.orgs.map((o) => o.id);
  switch (intent) {
    case "agenda": {
      const appts = (await getAppointmentsForPatient(pid, orgIds)).filter(
        (a) => a.start.slice(0, 10) >= todayIso() && a.status !== "cancelled" && a.status !== "completed" && a.status !== "no-show",
      );
      if (!appts.length) return "No tenés turnos próximos. Si querés, pedime uno.";
      const lines = await Promise.all(
        appts.map(async (a) => {
          const [prov, org] = await Promise.all([getProvider(a.providerId), getOrganization(a.organizationId)]);
          const when = new Date(a.start).toLocaleString("es-AR", {
            weekday: "long",
            day: "numeric",
            month: "long",
            hour: "2-digit",
            minute: "2-digit",
          });
          return `- **${when}** · ${prov?.name ?? ""} · ${a.reason}${actor.orgs.length > 1 ? ` · ${org?.name ?? ""}` : ""}`;
        }),
      );
      return `Tus próximos turnos:\n\n${lines.join("\n")}`;
    }
    case "demora": {
      const appt = await patientNextAppointment(pid, todayIso(), orgIds);
      const notices = (await listPatientNotices(pid, todayIso())).map((n) => n.message);
      if (!appt) return notices.length ? notices.join("\n\n") : "Hoy no tenés turno.";
      const a = await providerAgenda(appt.providerId, todayIso());
      const e = [a.inAttention, a.next, ...a.upcoming].find((x) => x?.appointmentId === appt.id);
      if (!e) return "Hoy no tenés turno pendiente.";
      if (e.status === "in-progress") return "Ya estás en atención.";
      const earlier = await earlierOpeningToday(appt.providerId, todayIso(), e.estimated);
      const delay =
        e.delayMinutes >= 5
          ? `Viene con **+${e.delayMinutes} min** de demora: te atenderían cerca de las **${e.estimated}**.`
          : "Viene en horario.";
      return `Tu turno de hoy es a las **${e.scheduled}** con ${a.providerName}. ${delay}${
        earlier ? ` Hay un lugar antes, a las ${earlier.time}: si lo querés, decime «quiero ir más temprano».` : ""
      }${notices.length ? `\n\n${notices.at(-1)}` : ""}`;
    }
    case "consultorio":
      return clinicInfo(orgIds);
    default:
      return null;
  }
}

/** Si el último mensaje es una consulta típica, la respuesta en Markdown; si no, null (va al agente). */
export async function quickAnswer(actor: Actor, text: string): Promise<{ intent: string; text: string } | null> {
  if (process.env.QUICK_ANSWERS === "off") return null;
  const m = matchQuickIntent(text, actor.role);
  if (!m) return null;
  const out =
    actor.role === "paciente" ? await answerPatient(actor, m.intent) : await answerStaff(actor, m.intent, m.day);
  return out ? { intent: m.intent, text: out } : null;
}
