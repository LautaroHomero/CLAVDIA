"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Actor, ProviderSettings } from "@/lib/domain/types";
import { ChangeRequestsCard, type ChangeReq } from "./change-requests";
import { BIG, Field, Page, Row, Section, Segmented } from "./page-ui";
import { send } from "./precios-view";
import { ProviderScheduleCard } from "./schedule-editor";
import { MfaRow } from "./mfa-setup";
import { PasswordField, passwordIssue } from "./password-field";
import { BTN, BTN_DARK, DurationStatsCard, FIELD } from "./system-shared";
import { ThemeToggle } from "./ui";

interface Profile {
  name: string;
  email: string;
  phone: string;
  dni: string;
  specialty: string | null;
}

/** Mi perfil: lo que es de la persona (no del consultorio). */
export function PerfilView({
  actor,
  providerSettings,
  changeRequests,
  flash,
  onDone,
  onLogout,
}: {
  actor: Actor;
  providerSettings: ProviderSettings | null;
  changeRequests: ChangeReq[];
  flash: string | null;
  onDone: (msg: string) => void;
  onLogout: () => void;
}) {
  const providerId = actor.activeOrg?.providerId;
  const [profile, setProfile] = useState<Profile | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/profile", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && d.ok && setProfile(d.profile))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [actor.activeOrg?.id]);

  return (
    <Page title="Mi perfil" subtitle="Tus datos y cómo se maneja tu agenda. Solo vos los cambiás." flash={flash}>
      {actor.role === "medico" && <ChangeRequestsCard items={changeRequests} onDone={onDone} />}
      <div>
        <Section title="Datos personales" description="El DNI identifica tu cuenta y no se puede cambiar.">
          {profile ? <ProfileForm initial={profile} onSaved={(p) => (setProfile(p), onDone("Guardé tus datos."))} /> : <p className="text-[13px] text-neutral-500">Cargando…</p>}
        </Section>

        {providerId && (
          <Section title="Mi horario" description="Los turnos que se pueden reservar salen de acá.">
            <ProviderScheduleCard providerId={providerId} canEdit onDone={onDone} />
            <DurationStatsCard />
          </Section>
        )}

        {actor.role === "medico" && providerSettings && (
          <Section title="Cambios de turno" description="Quién puede mover los turnos de tu agenda.">
            <ChangePolicy settings={providerSettings} onDone={onDone} />
          </Section>
        )}

        <Section title="Acceso y apariencia" description="La contraseña la elegís vos con un código de un solo uso. La verificación en dos pasos protege tu cuenta aunque se filtre la contraseña.">
          <div>
            {profile && <PasswordRow email={profile.email} dni={profile.dni} name={profile.name} phone={profile.phone} />}
            <MfaRow Row={Row} BTN={BTN} />
            <Row>
              <span className="min-w-0 flex-1">Tema</span>
              <ThemeToggle />
            </Row>
            <Row>
              <span className="min-w-0 flex-1">Sesión</span>
              <button type="button" className={BTN} onClick={onLogout}>
                Salir
              </button>
            </Row>
          </div>
        </Section>
      </div>
    </Page>
  );
}

function ProfileForm({ initial, onSaved }: { initial: Profile; onSaved: (p: Profile) => void }) {
  const router = useRouter();
  const [f, setF] = useState({ name: initial.name, email: initial.email, phone: initial.phone, specialty: initial.specialty ?? "" });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const needsPassword = f.email.trim().toLowerCase() !== initial.email.trim().toLowerCase() || f.phone.trim() !== initial.phone.trim();
  const dirty = needsPassword || f.name !== initial.name || f.specialty !== (initial.specialty ?? "");

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        const r = await send("/api/profile", "PATCH", { ...f, password: needsPassword ? password : undefined });
        setBusy(false);
        if (!r.ok) return setError(r.error ?? "No se pudo guardar.");
        setPassword("");
        onSaved({ ...initial, ...f, specialty: initial.specialty === null ? null : f.specialty });
        router.refresh();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nombre" value={f.name} onChange={set("name")} required />
        {initial.specialty !== null && <Field label="Especialidad" value={f.specialty} onChange={set("specialty")} required />}
        <Field label="Email" type="email" value={f.email} onChange={set("email")} required />
        <Field label="Teléfono" value={f.phone} onChange={set("phone")} />
        <Field label="DNI" value={initial.dni} disabled readOnly />
        {needsPassword && (
          <PasswordField
            label="Tu contraseña actual (para cambiar email o teléfono)"
            value={password}
            onChange={setPassword}
            inputClassName={`${FIELD} pr-[72px]`}
          />
        )}
      </div>
      {error && <p role="alert" className="text-[12.5px] text-neutral-200">{error}</p>}
      <button type="submit" className={`${BTN_DARK} ${BIG} self-start`} disabled={busy || !dirty || (needsPassword && !password)}>
        Guardar
      </button>
    </form>
  );
}

/** Cambiar la contraseña: el mismo código de un solo uso que «Olvidé mi contraseña». Al guardarla hay que volver a entrar. */
function PasswordRow({ email, dni, name, phone }: { email: string; dni: string; name: string; phone: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"idle" | "code">("idle");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const id = email ? { email } : { dni };

  return (
    <>
      <Row>
        <span className="min-w-0 flex-1">Contraseña de ingreso</span>
        {step === "idle" ? (
          <button
            type="button"
            className={BTN}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const r = await send("/api/auth/pin-reset/request", "POST", id);
              setBusy(false);
              if (!r.ok) return setMsg(r.error ?? "No se pudo enviar el código.");
              setStep("code");
              setMsg("Te mandamos un código por email. Vence en 10 minutos.");
            }}
          >
            Cambiar contraseña
          </button>
        ) : (
          <button type="button" className={BTN} onClick={() => (setStep("idle"), setMsg(""))}>
            Cancelar
          </button>
        )}
        {msg && <p role="status" className="basis-full text-[12.5px] text-neutral-400">{msg}</p>}
        {step === "code" && (
          <form
            className="flex basis-full flex-wrap items-end gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              const r = await send("/api/auth/pin-reset/confirm", "POST", { ...id, code, newPassword: password });
              setBusy(false);
              if (!r.ok) return setMsg(r.error ?? "No se pudo cambiar.");
              router.replace("/login");
            }}
          >
            <Field label="Código" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            <div className="min-w-[260px] flex-1">
              <PasswordField label="Contraseña nueva" mode="new" value={password} onChange={setPassword} context={{ dni, email, name, phone }} inputClassName={`${FIELD} pr-[72px]`} />
            </div>
            <button type="submit" className={`${BTN_DARK} ${BIG}`} disabled={busy || code.length !== 6 || passwordIssue(password, { dni, email, name, phone }) !== null}>
              Guardar contraseña
            </button>
          </form>
        )}
      </Row>
    </>
  );
}

function ChangePolicy({ settings, onDone }: { settings: ProviderSettings; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);

  async function patch(body: Partial<ProviderSettings>) {
    setBusy(true);
    const r = await send("/api/providers/settings", "PATCH", body);
    setBusy(false);
    onDone(r.ok ? "Política de cambios actualizada." : (r.error ?? "No se pudo guardar."));
  }

  return (
    <div>
      <Row>
        <span className="min-w-[180px] flex-1">¿Quién puede sacar o cambiar turnos?</span>
        <Segmented
          label="Quién puede cambiar turnos"
          value={settings.whoCanChange}
          disabled={busy}
          options={[
            { value: "anyone", label: "Cualquiera" },
            { value: "staff_only", label: "Solo recepción y yo" },
          ]}
          onChange={(v) => patch({ whoCanChange: v })}
        />
      </Row>
      <Row>
        <span className="min-w-[180px] flex-1">Cambios del paciente con menos de 24 h</span>
        <Segmented
          label="Cambios con menos de 24 horas"
          value={settings.lateChangePolicy}
          disabled={busy}
          options={[
            { value: "direct", label: "Directos" },
            { value: "needs_approval", label: "Con mi aprobación" },
          ]}
          onChange={(v) => patch({ lateChangePolicy: v })}
        />
      </Row>
    </div>
  );
}
