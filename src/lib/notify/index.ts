import nodemailer, { type Transporter } from "nodemailer";

/**
 * Outbound notifications (today: patient password-recovery codes).
 *
 * The provider is chosen per channel, based on which credentials are present
 * in the environment — not by one global switch — because a single request
 * (e.g. password recovery) may need to send over whichever channel the patient
 * picked. `channel: "email"` goes through SMTP (nodemailer, e.g. a Gmail del
 * consultorio) if `SMTP_USER`/`SMTP_PASS` are set, else through Resend if
 * `RESEND_API_KEY` is set;
 * `channel: "sms"` goes through Twilio if its credentials are set. Anything
 * without credentials configured falls back to logging to the server
 * console, which is enough for local dev and for a first deploy while a
 * provider is being chosen. `channel: "whatsapp"` goes through Twilio's
 * WhatsApp API using the account credentials and the sender number of the
 * org the message belongs to (`organizations.whatsapp_from`) — every
 * consultorio brings its own number; there is no global fallback sender.
 */

export type NotifyChannel = "email" | "sms" | "whatsapp";

export interface OutboundMessage {
  channel: NotifyChannel;
  /** Real destination: an email address or an E.164-ish phone number. */
  to: string;
  /** WhatsApp only: the sending org's own number (E.164). */
  from?: string;
  subject?: string;
  body: string;
  /**
   * WhatsApp only: plantilla aprobada por Meta (Twilio Content SID + variables
   * "1", "2", …). Obligatoria para mensajes que arrancamos nosotros (fuera de
   * la ventana de 24 h); si falta, se manda `body` como texto libre.
   */
  template?: { contentSid: string; variables: Record<string, string> };
}

export interface Notifier {
  send(msg: OutboundMessage): Promise<void>;
}

/** Dev transport — writes the message to the server log. Swap for Resend/Twilio in prod. */
class LogNotifier implements Notifier {
  async send(msg: OutboundMessage): Promise<void> {
    const rule = "─".repeat(56);
    console.info(
      `\n${rule}\n[notify:${msg.channel}] → ${msg.to}` +
        (msg.subject ? `\nasunto: ${msg.subject}` : "") +
        `\n${msg.body}\n${rule}\n`,
    );
  }
}

/**
 * Email transport via SMTP (nodemailer) — same setup as decles-stock. Free with
 * a Gmail del consultorio + "contraseña de aplicación" (needs 2-step
 * verification): SMTP_USER / SMTP_PASS. Optional: SMTP_HOST (default
 * smtp.gmail.com), SMTP_PORT (default 465), MAIL_FROM.
 */
const envVar = (k: string) => (process.env[k] ?? "").trim();
/** Google app passwords are shown with spaces ("abcd efgh ijkl mnop"): strip them. */
const smtpPass = () => envVar("SMTP_PASS").replace(/\s+/g, "");

export function smtpConfigured(): boolean {
  return Boolean(envVar("SMTP_USER") && smtpPass());
}

let smtpTransport: Transporter | null = null;

function smtp(): Transporter {
  if (!smtpTransport) {
    const port = Number(envVar("SMTP_PORT")) || 465;
    smtpTransport = nodemailer.createTransport({
      host: envVar("SMTP_HOST") || "smtp.gmail.com",
      port,
      secure: port === 465, // 465 = SSL directo; 587 = STARTTLS (obligatorio)
      requireTLS: port !== 465,
      auth: { user: envVar("SMTP_USER"), pass: smtpPass() },
      // Serverless functions must not hang waiting on the mail server.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return smtpTransport;
}

class SmtpNotifier implements Notifier {
  async send(msg: OutboundMessage): Promise<void> {
    if (msg.channel !== "email") {
      console.warn(`[notify:smtp] canal "${msg.channel}" no soportado (solo "email"); no se envió.`);
      return;
    }
    try {
      // Gmail only lets you send as the same account (or a verified alias):
      // MAIL_FROM mostly changes the display name.
      const from = envVar("MAIL_FROM") || `Klavdia <${envVar("SMTP_USER")}>`;
      await smtp().sendMail({ from, to: msg.to, subject: msg.subject ?? "Klavdia", text: msg.body });
    } catch (err) {
      // Best-effort like the other transports: never break the caller's flow.
      console.error(`[notify:smtp] no se pudo enviar a ${msg.to}:`, err instanceof Error ? err.message : err);
    }
  }
}

/**
 * Real email transport via Resend's REST API (https://resend.com/docs/api-reference/emails/send-email).
 * Uses `fetch` directly instead of the `resend` npm package — one HTTP call
 * doesn't justify a new dependency. Only handles `channel: "email"`.
 */
class ResendNotifier implements Notifier {
  async send(msg: OutboundMessage): Promise<void> {
    if (msg.channel !== "email") {
      console.warn(`[notify:resend] canal "${msg.channel}" no soportado (solo "email"); no se envió.`);
      return;
    }
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      console.error("[notify:resend] falta RESEND_API_KEY; no se pudo enviar el mail.");
      return;
    }
    const from = process.env.RESEND_FROM?.trim() || "Klavdia <onboarding@resend.dev>";
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [msg.to],
          subject: msg.subject ?? "Klavdia",
          text: msg.body,
        }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        console.error(`[notify:resend] Resend respondió ${res.status} al enviar a ${msg.to}: ${detail}`);
      }
    } catch (err) {
      // Never let a delivery failure break the caller's flow (booking, password
      // recovery, etc.) — this is best-effort, logged for follow-up.
      console.error(`[notify:resend] error de red enviando a ${msg.to}:`, err);
    }
  }
}

/**
 * Real SMS transport via Twilio's REST API
 * (https://www.twilio.com/docs/sms/api/message-resource#create-a-message-resource).
 * Uses `fetch` directly instead of the `twilio` npm package — one HTTP call
 * doesn't justify a new dependency. Only handles `channel: "sms"`. Uses
 * `TWILIO_FROM` (a separate, SMS-capable Twilio number) — deliberately not
 * the per-org WhatsApp sender number (a distinct Twilio resource).
 */
class TwilioSmsNotifier implements Notifier {
  async send(msg: OutboundMessage): Promise<void> {
    if (msg.channel !== "sms") {
      console.warn(`[notify:twilio] canal "${msg.channel}" no soportado (solo "sms"); no se envió.`);
      return;
    }
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_FROM?.trim();
    if (!accountSid || !authToken || !from) {
      console.error("[notify:twilio] falta TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_FROM; no se pudo enviar el SMS.");
      return;
    }
    try {
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ To: msg.to, From: from, Body: msg.body }),
        },
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        console.error(`[notify:twilio] Twilio respondió ${res.status} al enviar a ${msg.to}: ${detail}`);
      }
    } catch (err) {
      // Never let a delivery failure break the caller's flow (booking, password
      // recovery, etc.) — this is best-effort, logged for follow-up.
      console.error(`[notify:twilio] error de red enviando a ${msg.to}:`, err);
    }
  }
}

/**
 * Best-effort normalization of a phone typed by hand into E.164, assuming
 * Argentina when there is no country code (the product's market today).
 * Argentine mobiles need the `9` after `54` for WhatsApp (`+54 9 11 ...`).
 * Returns undefined if it doesn't look like a usable number.
 */
export function toE164(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  let d = raw.replace(/\D/g, "");
  if (raw.trim().startsWith("00")) d = d.slice(2);
  if (!raw.trim().startsWith("+") && !d.startsWith("54")) {
    d = d.replace(/^0+/, "");
    d = `54${d}`;
  }
  if (d.startsWith("54") && !d.startsWith("549")) d = `549${d.slice(2).replace(/^0+/, "")}`;
  return d.length >= 11 && d.length <= 15 ? `+${d}` : undefined;
}

/** True when the Twilio account credentials for WhatsApp are present (the sender number is per org). */
export function whatsappCredentialsSet(): boolean {
  return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
}

/**
 * WhatsApp via Twilio (same Messages endpoint as SMS, with `whatsapp:`-prefixed
 * numbers). Free-form text only works inside the 24 h window after the patient
 * last wrote to us — outside it WhatsApp requires an approved template; the
 * Twilio sandbox has the same rule (the patient must first send the join code).
 */
class TwilioWhatsAppNotifier implements Notifier {
  async send(msg: OutboundMessage): Promise<void> {
    if (msg.channel !== "whatsapp") {
      console.warn(`[notify:whatsapp] canal "${msg.channel}" no soportado (solo "whatsapp"); no se envió.`);
      return;
    }
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const from = toE164(msg.from);
    const to = toE164(msg.to);
    if (!accountSid || !authToken) {
      console.error("[notify:whatsapp] falta TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN; no se envió.");
      return;
    }
    if (!from) {
      console.error("[notify:whatsapp] el consultorio no tiene número de WhatsApp configurado; no se envió.");
      return;
    }
    if (!to) {
      console.error(`[notify:whatsapp] teléfono no válido "${msg.to}"; no se envió.`);
      return;
    }
    try {
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            To: `whatsapp:${to}`,
            From: `whatsapp:${from}`,
            ...(msg.template
              ? { ContentSid: msg.template.contentSid, ContentVariables: JSON.stringify(msg.template.variables) }
              : { Body: msg.body }),
          }),
        },
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        console.error(`[notify:whatsapp] Twilio respondió ${res.status} al enviar a ${to}: ${detail}`);
      }
    } catch (err) {
      console.error(`[notify:whatsapp] error de red enviando a ${to}:`, err);
    }
  }
}

const logNotifier = new LogNotifier();
let whatsappNotifier: Notifier | undefined;
let resendNotifier: Notifier | undefined;
let smtpNotifier: Notifier | undefined;
let twilioNotifier: Notifier | undefined;

function notifierFor(channel: NotifyChannel): Notifier {
  switch (channel) {
    case "email":
      if (smtpConfigured()) {
        smtpNotifier ??= new SmtpNotifier();
        return smtpNotifier;
      }
      if (process.env.RESEND_API_KEY) {
        resendNotifier ??= new ResendNotifier();
        return resendNotifier;
      }
      return logNotifier;
    case "sms":
      if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM) {
        twilioNotifier ??= new TwilioSmsNotifier();
        return twilioNotifier;
      }
      return logNotifier;
    case "whatsapp":
      if (whatsappCredentialsSet()) {
        whatsappNotifier ??= new TwilioWhatsAppNotifier();
        return whatsappNotifier;
      }
      return logNotifier;
    default:
      return logNotifier;
  }
}

/**
 * Dispatches per-message to whichever provider is configured for that
 * message's channel (see `notifierFor`), so email and SMS can be active at
 * the same time instead of one global transport switch.
 */
class RoutingNotifier implements Notifier {
  async send(msg: OutboundMessage): Promise<void> {
    const notifier = notifierFor(msg.channel);
    // In dev, always show the message in the server console — even when a real
    // provider is configured — so codes/links can be tested when delivery
    // fails or the destination isn't a real inbox. `NOTIFY_CONSOLE=off` mutes it.
    if (
      notifier !== logNotifier &&
      process.env.NODE_ENV !== "production" &&
      process.env.NOTIFY_CONSOLE !== "off"
    ) {
      await logNotifier.send(msg);
    }
    return notifier.send(msg);
  }
}

const routingNotifier = new RoutingNotifier();

export function getNotifier(): Notifier {
  return routingNotifier;
}
