"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SPECIALTIES } from "@/lib/domain/specialties";
import { localToday } from "@/app/system-shared";
import { ThemeToggle, Wordmark } from "@/app/ui";
import { IntroBrand } from "@/app/brand-intro";
import { INSURER_LIST, InsurerDatalist } from "@/app/insurer-datalist";
import { PasswordField, passwordIssue } from "@/app/password-field";
import { MfaSetup } from "@/app/mfa-setup";

type Screen = "login" | "choose" | "signup" | "new-org" | "reset" | "mfa-setup";
type Done = { mfaSetupRequired?: boolean } | undefined;
type OrgOpt = { id: string; name: string; address?: string; city?: string };
type FounderRole = "recepcion" | "medico";
const OTHER_SPECIALTY = "__other__";

const FIELD =
  "w-full rounded-md border border-neutral-800 bg-surface px-3.5 py-2.5 text-[15px] text-fg placeholder:text-neutral-600 transition-colors focus:border-accent-700 focus:outline-none light:rounded-full light:border-transparent light:bg-neutral-900 light:focus:border-accent";
/** Campo de las altas y de "Elegí tu contraseña": en oscuro va sobre el fondo, no sobre la superficie. */
const FORM_FIELD =
  "h-11 w-full rounded-md border border-neutral-800 bg-bg px-3 text-[14px] text-fg placeholder:text-neutral-600 transition-colors hover:border-neutral-700 focus:border-fg focus:outline-none light:rounded-full light:border-transparent light:bg-neutral-900 light:focus:border-accent";
const FORM_LABEL = "block text-[12px] text-neutral-500";
const PRIMARY =
  "group h-11 w-full rounded-md border border-accent bg-accent px-4 text-[14px] font-medium text-bg transition-[opacity,transform] hover:opacity-85 active:translate-y-px disabled:opacity-40 light:rounded-full";
const GHOST =
  "w-full rounded-md border border-neutral-800 px-4 py-2.5 text-[14px] text-neutral-300 transition-[color,background-color,border-color,transform] hover:border-accent-700 hover:bg-accent-900 active:translate-y-px disabled:opacity-40 light:rounded-full light:border-transparent light:bg-neutral-900 light:hover:border-transparent! light:hover:bg-accent-800!";
const LINK =
  "inline-flex min-h-11 items-center text-[13px] font-medium text-muted underline decoration-hairline-strong underline-offset-4 hover:text-ink";

export default function LoginPage() {
  const router = useRouter();
  const [screen, setScreen] = useState<Screen>("login");
  const [orgs, setOrgs] = useState<OrgOpt[]>([]);
  const [wizardStep, setWizardStep] = useState(0);
  // El diseño ensancha las altas: 440 px donde hay dos columnas, 400 px en el resto del asistente.
  const width =
    screen === "signup" || (screen === "new-org" && wizardStep === 1)
      ? "max-w-[440px]"
      : screen === "new-org"
        ? "max-w-[400px]"
        : "max-w-[360px]";

  useEffect(() => {
    fetch("/api/organizations")
      .then((r) => r.json())
      .then((d) => setOrgs(d.organizations ?? []))
      .catch(() => {});
  }, []);

  const go = () => {
    router.replace("/");
    router.refresh();
  };
  // El equipo sin segundo factor activo pasa por la activación antes de entrar a nada.
  const finish = (d?: Done) => (d?.mfaSetupRequired ? setScreen("mfa-setup") : go());

  return (
    <main className="flex min-h-screen flex-col lg:flex-row">
      <h1 className="sr-only">Klavdia — Iniciar sesión</h1>
      <section className="flex min-h-[36vh] flex-col justify-between bg-header px-8 pb-10 pt-8 lg:min-h-screen lg:flex-1 lg:border-r lg:border-neutral-800 lg:px-12 lg:pb-14">
        <Wordmark size={17} />
        <div className="flex flex-col gap-8">
          <IntroBrand size="clamp(48px, 6vw, 96px)" />
          <p className="max-w-[460px] font-display text-[22px] font-medium leading-tight tracking-[-.01em] [text-wrap:balance] lg:text-[28px]">
            La agenda de tu consultorio, siempre al día.
          </p>
        </div>
      </section>

      <section className="relative flex flex-1 items-center justify-center px-6 py-12">
        <div className="absolute right-6 top-5">
          <ThemeToggle compact />
        </div>
        <div className={`w-full ${width} space-y-6`}>
      {screen === "login" && (
        <EmailLogin orgs={orgs} onDone={finish} onForgot={() => setScreen("reset")} onSignup={() => setScreen("choose")} />
      )}

      {screen === "choose" && (
        <Framed onBack={() => setScreen("login")}>
          <div className="space-y-3">
            <div className="pb-1">
              <h2 className="font-display text-[26px] font-medium tracking-[-.01em]">¿Cómo vas a usar Klavdia?</h2>
              <p className="mt-1.5 text-[14px] text-neutral-400">Elegí una opción para crear tu cuenta.</p>
            </div>
            <button onClick={() => setScreen("signup")} className={`${GHOST} flex h-14 items-center justify-between px-[18px] text-left`}>
              Soy paciente <span aria-hidden>→</span>
            </button>
            <button onClick={() => setScreen("new-org")} className={`${GHOST} flex h-14 items-center justify-between px-[18px] text-left`}>
              Tengo un consultorio <span aria-hidden>→</span>
            </button>
          </div>
        </Framed>
      )}

      {screen === "signup" && (
        <Framed onBack={() => setScreen("login")}>
          <PacienteSignup orgs={orgs} onDone={go} />
        </Framed>
      )}

      {screen === "mfa-setup" && <MfaSetup onDone={go} />}

      {screen === "reset" && (
        <Framed onBack={() => setScreen("login")}>
          <PasswordReset onDone={go} />
        </Framed>
      )}

      {screen === "new-org" && (
        <Framed
          onBack={() => {
            setWizardStep(0);
            setScreen("login");
          }}
        >
          <NewOrgWizard onDone={finish} onStep={setWizardStep} />
        </Framed>
      )}
        </div>
      </section>
    </main>
  );
}

function Framed({ children, onBack }: { children: React.ReactNode; onBack: () => void }) {
  return (
    <div className="space-y-5">
      <button onClick={onBack} className="text-[12px] text-muted hover:text-ink">
        ← volver
      </button>
      <div>{children}</div>
    </div>
  );
}

function Err({ msg }: { msg: string }) {
  return msg ? (
    <p role="alert" className="text-[13px] text-neutral-200">
      {msg}
    </p>
  ) : null;
}

// ---------------------------------------------------------------------------
// Login — email o DNI + contraseña, with the multi-org picker
// ---------------------------------------------------------------------------

function EmailLogin({
  orgs,
  onDone,
  onForgot,
  onSignup,
}: {
  orgs: OrgOpt[];
  onDone: (d?: Done) => void;
  onForgot: () => void;
  onSignup: () => void;
}) {
  const [ident, setIdent] = useState("");
  const [password, setPassword] = useState("");
  const [orgChoice, setOrgChoice] = useState<string | undefined>();
  const [mfa, setMfa] = useState(false);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<OrgOpt[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(organizationId?: string) {
    const org = organizationId ?? orgChoice;
    if (organizationId) setOrgChoice(organizationId);
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: ident.trim(), password, organizationId: org, code: mfa ? code.trim() : undefined }),
      });
      const d = await r.json();
      if (d.mfaRequired) {
        // Contraseña correcta: falta el segundo factor. La contraseña se conserva para reenviarla con el código.
        setMfa(true);
        setPending(null);
        setCode("");
        if (!d.ok) setError(d.error ?? "Código incorrecto.");
        return;
      }
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo iniciar sesión.");
        setPassword("");
        return;
      }
      if (d.needsOrg) {
        setPending(d.organizations);
        return;
      }
      onDone(d);
    } finally {
      setBusy(false);
    }
  }

  if (mfa) {
    return (
      <Framed
        onBack={() => {
          setMfa(false);
          setCode("");
          setPassword("");
          setOrgChoice(undefined);
          setError("");
        }}
      >
        <div className="space-y-4">
          <div>
            <h2 className="font-display text-[26px] font-medium tracking-[-.01em]">Verificación en dos pasos</h2>
            <p className="mt-1.5 text-[14px] leading-normal text-neutral-400">
              Escribí el código de 6 dígitos que muestra tu app autenticadora.
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="login-code" className="block text-[12.5px] text-neutral-400">
              Código
            </label>
            <input
              id="login-code"
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.slice(0, 11))}
              onKeyDown={(e) => e.key === "Enter" && code.trim() && !busy && submit()}
              inputMode="text"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="000000"
              className={`${FIELD} tracking-[0.25em]`}
            />
          </div>
          <button onClick={() => submit()} disabled={busy || !code.trim()} className={PRIMARY}>
            Verificar <span className="inline-block transition-transform group-hover:translate-x-1">→</span>
          </button>
          <Err msg={error} />
          <p className="text-[12.5px] leading-normal text-neutral-500">
            ¿Perdiste el teléfono? Escribí en ese mismo campo uno de tus <strong className="font-medium text-neutral-300">códigos de recuperación</strong>{" "}
            (cada uno sirve una vez).
          </p>
        </div>
      </Framed>
    );
  }

  if (pending) {
    return (
      <Framed
        onBack={() => {
          setPending(null);
          setPassword("");
          setError("");
        }}
      >
        <div className="space-y-5">
          <div>
            <h2 className="font-display text-[26px] font-medium tracking-[-.01em]">¿En qué consultorio entrás?</h2>
            <p className="mt-1.5 text-[14px] text-neutral-400">Tu usuario está en más de uno. Podés cambiar después desde el menú.</p>
          </div>
          <div className="space-y-2.5">
            {pending.map((o) => {
              const info = orgs.find((x) => x.id === o.id);
              const place = [info?.address, info?.city].filter(Boolean).join(" · ");
              return (
                <button
                  key={o.id}
                  onClick={() => submit(o.id)}
                  disabled={busy}
                  className={`${GHOST} flex min-h-14 items-center justify-between gap-3 px-[18px] text-left`}
                >
                  <span className="min-w-0">
                    <span className="block text-[15px]">{o.name}</span>
                    {place && <span className="block text-[12.5px] text-neutral-500">{place}</span>}
                  </span>
                  <span aria-hidden>→</span>
                </button>
              );
            })}
          </div>
          <Err msg={error} />
        </div>
      </Framed>
    );
  }

  return (
    <>
      <div>
        <h2 className="font-display text-[26px] font-medium tracking-[-.01em]">Ingresar</h2>
        <p className="mt-1.5 text-[14px] text-neutral-400">Con tu DNI o email y tu contraseña.</p>
      </div>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="login-ident" className="block text-[12.5px] text-neutral-400">
            Email o DNI
          </label>
          <input
            id="login-ident"
            autoComplete="username"
            autoFocus
            value={ident}
            onChange={(e) => setIdent(e.target.value)}
            placeholder="tu@email.com o tu DNI"
            className={FIELD}
          />
        </div>
        <PasswordField
          label="Contraseña"
          value={password}
          onChange={setPassword}
          onEnter={() => ident.trim() && password && !busy && submit()}
          disabled={busy}
          inputClassName={`${FIELD} pr-[72px]`}
          labelClassName="block text-[12.5px] text-neutral-400"
        />
      </div>
      <button onClick={() => submit()} disabled={busy || !ident.trim() || !password} className={PRIMARY}>
        Entrar <span className="inline-block transition-transform group-hover:translate-x-1">→</span>
      </button>
      <Err msg={error} />
      <div className="flex flex-col items-start text-[13px] text-muted">
        <button type="button" onClick={onForgot} className={LINK}>
          Olvidé mi contraseña
        </button>
        <p>
          ¿Primera vez?{" "}
          <button type="button" onClick={onSignup} className={LINK}>
            Creá tu cuenta
          </button>
        </p>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Recuperar contraseña — código de un solo uso por email / SMS, y después la contraseña nueva
// ---------------------------------------------------------------------------

function PasswordReset({ onDone }: { onDone: () => void }) {
  const [phase, setPhase] = useState<"request" | "confirm">("request");
  const [ident, setIdent] = useState("");
  const [channel, setChannel] = useState<"email" | "sms" | "whatsapp">("email");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const identBody = () => (ident.includes("@") ? { email: ident.trim() } : { dni: ident.trim() });

  async function request() {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const r = await fetch("/api/auth/pin-reset/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...identBody(), channel }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return setError(d.error ?? "No se pudo enviar el código.");
      setMsg(d.message ?? "Si los datos son correctos, te enviamos un código.");
      setPhase("confirm");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/auth/pin-reset/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...identBody(), code: code.trim(), newPassword }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return setError(d.error ?? "No se pudo restablecer la contraseña.");
      if (d.staff) {
        setPhase("request");
        setCode("");
        setNewPassword("");
        setMsg(d.message ?? "Contraseña actualizada. Iniciá sesión.");
        return;
      }
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="font-display text-[26px] font-medium tracking-[-.01em]">{phase === "request" ? "Recuperar la contraseña" : "Elegí tu contraseña"}</h2>
        <p className="mt-1.5 text-[14px] text-neutral-400">
          {phase === "request"
            ? "Te mandamos un código de un solo uso a tu email o celular."
            : "Escribí el código que te mandamos y elegí tu contraseña nueva."}
        </p>
      </div>
      {phase === "request" ? (
        <>
          <p className="text-[13px] leading-normal text-neutral-400">
            Ingresá tu email o DNI. Te lo mandamos por email, SMS o WhatsApp al que figura en tu ficha.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setChannel("email")}
              className={`flex-1 rounded-md border px-3.5 py-2 text-[14px] font-medium transition-colors ${
                channel === "email" ? "border-fg bg-surface" : "border-neutral-800 text-neutral-300 hover:border-neutral-600"
              }`}
            >
              Email
            </button>
            <button
              type="button"
              onClick={() => setChannel("sms")}
              className={`flex-1 rounded-md border px-3.5 py-2 text-[14px] font-medium transition-colors ${
                channel === "sms" ? "border-fg bg-surface" : "border-neutral-800 text-neutral-300 hover:border-neutral-600"
              }`}
            >
              SMS
            </button>
            <button
              type="button"
              onClick={() => setChannel("whatsapp")}
              className={`flex-1 rounded-md border px-3.5 py-2 text-[14px] font-medium transition-colors ${
                channel === "whatsapp" ? "border-fg bg-surface" : "border-neutral-800 text-neutral-300 hover:border-neutral-600"
              }`}
            >
              WhatsApp
            </button>
          </div>
          <label className="block space-y-1.5">
            <span className={FORM_LABEL}>Email o DNI</span>
            <input
              autoFocus
              value={ident}
              onChange={(e) => setIdent(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && ident.trim() && request()}
              className={FORM_FIELD}
            />
          </label>
          <button onClick={request} disabled={busy || !ident.trim()} className={PRIMARY}>
            Enviar código
          </button>
        </>
      ) : (
        <>
          {msg && <p className="text-[13px] text-muted">{msg}</p>}
          <label className="block space-y-1.5">
            <span className={FORM_LABEL}>Código recibido (6 dígitos)</span>
            <input
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              className={`${FORM_FIELD} tracking-[0.3em]`}
            />
          </label>
          <PasswordField
            label="Contraseña nueva"
            mode="new"
            value={newPassword}
            onChange={setNewPassword}
            context={ident.includes("@") ? { email: ident } : { dni: ident }}
          />
          <button
            onClick={confirm}
            disabled={busy || code.length !== 6 || passwordIssue(newPassword, ident.includes("@") ? { email: ident } : { dni: ident }) !== null}
            className={PRIMARY}
          >
            Guardar contraseña y entrar
          </button>
          <button onClick={() => setPhase("request")} className={LINK}>
            Pedir otro código
          </button>
        </>
      )}
      <Err msg={error} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Patient self-signup
// ---------------------------------------------------------------------------

function PacienteSignup({ orgs, onDone }: { orgs: OrgOpt[]; onDone: () => void }) {
  const [f, setF] = useState({
    fullName: "",
    dni: "",
    dateOfBirth: "",
    coverage: "",
    email: "",
    phone: "",
    password: "",
    organizationId: orgs[0]?.id ?? "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });

  // Si todavía no eligió consultorio, vale el primero de la lista (que puede llegar después del primer render).
  const organizationId = f.organizationId || orgs[0]?.id || "";

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/patients", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...f, organizationId }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return setError(d.error ?? "No se pudo registrar.");
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-[26px] font-medium tracking-[-.01em]">Creá tu cuenta de paciente</h2>
        <p className="mt-1.5 text-[14px] text-neutral-400">Con tu DNI vemos si ya tenés ficha en algún consultorio.</p>
      </div>
      <div className="space-y-3.5">
        <label className="block space-y-1.5"><span className={FORM_LABEL}>Nombre y apellido</span><input value={f.fullName} onChange={set("fullName")} className={FORM_FIELD} /></label>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-3">
          <label className="block space-y-1.5"><span className={FORM_LABEL}>DNI</span><input value={f.dni} onChange={set("dni")} className={FORM_FIELD} /></label>
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Fecha de nacimiento</span><input type="date" value={f.dateOfBirth} onChange={set("dateOfBirth")} max={localToday()} className={FORM_FIELD} /></label>
        </div>
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-3">
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Cobertura</span><input value={f.coverage} onChange={set("coverage")} list={INSURER_LIST} placeholder="Obra social, prepaga o Particular" className={FORM_FIELD} /><InsurerDatalist /></label>
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Teléfono</span><input value={f.phone} onChange={set("phone")} className={FORM_FIELD} /></label>
        </div>
        <div className="space-y-1.5">
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Email</span><input type="email" value={f.email} onChange={set("email")} aria-describedby="signup-email-help" className={FORM_FIELD} /></label>
          <p id="signup-email-help" className="text-[12px] leading-normal text-neutral-500">
            Te sirve para entrar y, con el teléfono, para recuperar la contraseña. Si el consultorio ya te cargó, tienen que coincidir con los de tu ficha.
          </p>
        </div>
        <PasswordField
          label="Elegí una contraseña"
          mode="new"
          value={f.password}
          onChange={(v) => setF({ ...f, password: v })}
          context={{ dni: f.dni, email: f.email, name: f.fullName, phone: f.phone }}
        />
        <label className="block space-y-1.5">
          <span className={FORM_LABEL}>Consultorio</span>
          <select value={organizationId} onChange={set("organizationId")} className={FORM_FIELD}>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button
        onClick={submit}
        disabled={
          busy ||
          !f.fullName.trim() ||
          !f.dni.trim() ||
          !f.dateOfBirth.trim() ||
          !f.coverage.trim() ||
          !f.email.trim() ||
          !f.phone.trim() ||
          passwordIssue(f.password, { dni: f.dni, email: f.email, name: f.fullName, phone: f.phone }) !== null
        }
        className={PRIMARY}
      >
        Crear mi cuenta <span className="inline-block transition-transform group-hover:translate-x-1">→</span>
      </button>
      <Err msg={error} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// New organization — 3-step wizard
// ---------------------------------------------------------------------------

const STEPS = ["El consultorio", "Tu cuenta", "Confirmar"] as const;

function NewOrgWizard({ onDone, onStep }: { onDone: (d?: Done) => void; onStep: (step: number) => void }) {
  const [step, setStepState] = useState(0);
  const setStep = (n: number) => {
    setStepState(n);
    onStep(n);
  };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    orgName: "",
    address: "",
    city: "",
    phone: "",
    hours: "Lunes a viernes de 8 a 18 h",
    founderName: "",
    founderEmail: "",
    founderDni: "",
    founderPhone: "",
    password: "",
    founderRole: "recepcion" as FounderRole,
    specialty: "",
    specialtyOther: "",
    roomLabel: "",
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });

  const specialty = f.specialty === OTHER_SPECIALTY ? f.specialtyOther.trim() : f.specialty;
  const step1ok = f.orgName.trim().length > 1;
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.founderEmail.trim());
  const step2ok =
    f.founderName.trim().length > 1 &&
    emailOk &&
    f.founderDni.replace(/\D/g, "").length >= 7 &&
    f.founderPhone.replace(/\D/g, "").length >= 8 &&
    passwordIssue(f.password, { dni: f.founderDni, email: f.founderEmail, name: f.founderName, phone: f.founderPhone }) === null &&
    (f.founderRole === "recepcion" || specialty.length > 1);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/organizations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...f,
          specialty: f.founderRole === "medico" ? specialty : undefined,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo crear.");
        return;
      }
      onDone(d);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-2">
        {STEPS.map((label, i) => (
          <div key={label} className="flex flex-1 flex-col gap-1.5">
            <div className={`h-1 rounded-full ${i <= step ? "bg-ink" : "bg-hairline"}`} aria-hidden />
            <span className={`text-[11px] ${i === step ? "font-medium text-ink" : "text-muted"}`}>
              {i + 1}. {label}
            </span>
          </div>
        ))}
      </div>

      {step === 0 && (
        <div className="space-y-3.5">
          <div className="pb-1.5"><h2 className="font-display text-[26px] font-medium tracking-[-.01em]">Creá tu consultorio</h2><p className="mt-1.5 text-[14px] text-neutral-400">Dónde queda y cómo se llama.</p></div>
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Nombre del consultorio</span><input autoFocus value={f.orgName} onChange={set("orgName")} className={FORM_FIELD} /></label>
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Dirección (calle y número)</span><input value={f.address} onChange={set("address")} className={FORM_FIELD} /></label>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-3">
            <label className="block space-y-1.5"><span className={FORM_LABEL}>Localidad / ciudad</span><input value={f.city} onChange={set("city")} className={FORM_FIELD} /></label>
            <label className="block space-y-1.5"><span className={FORM_LABEL}>Teléfono de contacto</span><input value={f.phone} onChange={set("phone")} className={FORM_FIELD} /></label>
          </div>
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Días y horarios de atención</span><input value={f.hours} onChange={set("hours")} className={FORM_FIELD} /></label>
          <button onClick={() => setStep(1)} disabled={!step1ok} className={PRIMARY}>
            Siguiente <span className="inline-block transition-transform group-hover:translate-x-1">→</span>
          </button>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-3.5">
          <div className="pb-1.5"><h2 className="font-display text-[26px] font-medium tracking-[-.01em]">Tu cuenta</h2><p className="mt-1.5 text-[14px] text-neutral-400">Tu usuario para administrar el consultorio.</p></div>
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Tu nombre completo</span><input autoFocus value={f.founderName} onChange={set("founderName")} className={FORM_FIELD} /></label>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-3">
            <label className="block space-y-1.5"><span className={FORM_LABEL}>Tu DNI</span><input value={f.founderDni} onChange={set("founderDni")} className={FORM_FIELD} /></label>
            <label className="block space-y-1.5"><span className={FORM_LABEL}>Teléfono</span><input value={f.founderPhone} onChange={set("founderPhone")} className={FORM_FIELD} /></label>
          </div>
          <label className="block space-y-1.5"><span className={FORM_LABEL}>Email (para ingresar)</span><input type="email" value={f.founderEmail} onChange={set("founderEmail")} className={FORM_FIELD} /></label>
          <PasswordField
            label="Elegí una contraseña"
            mode="new"
            value={f.password}
            onChange={(v) => setF({ ...f, password: v })}
            context={{ dni: f.founderDni, email: f.founderEmail, name: f.founderName, phone: f.founderPhone }}
          />

          <p className="pt-1 text-[13px] font-medium text-ink">¿Cómo vas a usar la plataforma?</p>
          <div className="grid grid-cols-1 gap-2">
            <RoleOption
              active={f.founderRole === "recepcion"}
              title="Secretaría administrativa"
              desc="Gestiono la agenda, doy de alta pacientes y profesionales."
              onClick={() => setF({ ...f, founderRole: "recepcion" })}
            />
            <RoleOption
              active={f.founderRole === "medico"}
              title="Profesional de la salud"
              desc="Atiendo pacientes. Como fundador/a, también podés dar de alta a otros."
              onClick={() => setF({ ...f, founderRole: "medico" })}
            />
          </div>

          {f.founderRole === "medico" && (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-3">
              <label className="block space-y-1.5">
                <span className={FORM_LABEL}>Tipo de profesional</span>
                <select value={f.specialty} onChange={set("specialty")} className={FORM_FIELD}>
                  <option value="">Elegí…</option>
                  {SPECIALTIES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                  <option value={OTHER_SPECIALTY}>Otra…</option>
                </select>
              </label>
              <label className="block space-y-1.5"><span className={FORM_LABEL}>Consultorio / box (opcional)</span><input value={f.roomLabel} onChange={set("roomLabel")} className={FORM_FIELD} /></label>
              {f.specialty === OTHER_SPECIALTY && (
                <input
                  value={f.specialtyOther}
                  onChange={set("specialtyOther")}
                  aria-label="Especificá la especialidad / profesión" placeholder="Especificá la especialidad / profesión"
                  className={`${FORM_FIELD} sm:col-span-2`}
                />
              )}
            </div>
          )}

          <div className="flex gap-2">
            <button onClick={() => setStep(0)} className={`${GHOST} h-11 w-auto! shrink-0 py-0`}>
              Atrás
            </button>
            <button onClick={() => setStep(2)} disabled={!step2ok} className={PRIMARY}>
              Siguiente <span className="inline-block transition-transform group-hover:translate-x-1">→</span>
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <div><h2 className="font-display text-[26px] font-medium tracking-[-.01em]">Revisá antes de crear</h2><p className="mt-1.5 text-[14px] text-neutral-400">Después vas a poder cambiar todo desde Datos y turnos online.</p></div>
          <dl className="flex flex-col border-t border-neutral-800 text-[14px]">
            <Review label="Consultorio" value={f.orgName} />
            <Review label="Dirección" value={[f.address, f.city].filter(Boolean).join(", ")} />
            <Review label="Teléfono" value={f.phone} />
            <Review label="Horarios" value={f.hours} />
            <Review label="Tu nombre" value={f.founderName} />
            <Review label="Email" value={f.founderEmail} />
            <Review
              label="Rol"
              value={
                f.founderRole === "recepcion"
                  ? "Secretaría administrativa"
                  : `Profesional · ${specialty}${f.roomLabel ? ` · ${f.roomLabel}` : ""}`
              }
            />
          </dl>
          <p className="text-[13px] leading-normal text-neutral-400">
            Después vas a poder dar de alta profesionales y pacientes desde Equipo, Pacientes o el chat.
          </p>
          <div className="flex gap-2">
            <button onClick={() => setStep(1)} className={`${GHOST} h-11 w-auto! shrink-0 py-0`}>
              Atrás
            </button>
            <button onClick={submit} disabled={busy} className={PRIMARY}>
              Crear consultorio y entrar
            </button>
          </div>
          <Err msg={error} />
        </div>
      )}
    </div>
  );
}

function RoleOption({
  active,
  title,
  desc,
  onClick,
}: {
  active: boolean;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-start gap-3 rounded-md border px-4 py-3.5 text-left transition-colors ${
        active ? "border-fg bg-surface" : "border-neutral-800 hover:border-neutral-600"
      }`}
    >
      <span className="mt-[3px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-fg" aria-hidden>
        {active && <span className="h-1.5 w-1.5 rounded-full bg-fg" />}
      </span>
      <span>
        <span className="block text-[14.5px] font-medium">{title}</span>
        <span className="mt-0.5 block text-[13px] text-neutral-400">{desc}</span>
      </span>
    </button>
  );
}

function Review({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-neutral-800 py-[11px]">
      <dt className="shrink-0 text-neutral-400">{label}</dt>
      <dd className="min-w-0 text-right text-ink">{value || "—"}</dd>
    </div>
  );
}
